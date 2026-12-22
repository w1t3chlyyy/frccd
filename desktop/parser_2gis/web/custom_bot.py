"""Локальное подключение собственного Telegram-бота (@BotFather) без TG Premium.

Работает через Telegram Chat Automation / Business Bot API (`business_connection`
и `business_message` + отправка с `business_connection_id`). В актуальных версиях
Telegram привязка бота к личному аккаунту больше не требует подписку Premium:
  1. В @BotFather → /mybots → Bot Settings → Business Mode → Turn On.
  2. В Telegram → Настройки → Автоматизация чатов (или Telegram Business → Чат-боты)
     добавить своего бота и разрешить доступ к личным чатам.

Безопасность:
  - Токен хранится только локально в ~/.parser_2gis/tg_bot.json (chmod 0600 на POSIX).
  - Сырой токен никогда не возвращается в API-ответах и не пишется в логи.
  - Все запросы идут строго на https://api.telegram.org/bot<token>/<method>.
  - Сохраняются только входящие личные чаты за последние 24 часа.
"""
from __future__ import annotations

import base64
import json
import os
import re
import threading
import time
from pathlib import Path
from typing import Any

import requests

_TOKEN_RE = re.compile(r'^\d{5,15}:[A-Za-z0-9_-]{30,64}$')
_USERNAME_RE = re.compile(r'^[A-Za-z0-9_]{4,32}$')
_CHAT_ID_RE = re.compile(r'^\d{1,16}$')
_PNG_MAGIC = b'\x89PNG\r\n\x1a\n'
_CHAT_TTL_SEC = 24 * 60 * 60
_LOCK = threading.Lock()


def _cfg_path() -> Path:
    return Path.home() / '.parser_2gis' / 'tg_bot.json'


def _mask_token(token: str) -> str:
    if not token or ':' not in token:
        return ''
    bot_id, secret = token.split(':', 1)
    tail = secret[-4:] if len(secret) >= 8 else ''
    return f'{bot_id}:••••{tail}'


def _prune_chats(chats: Any, now: float | None = None) -> dict[str, dict[str, Any]]:
    cur = time.time() if now is None else now
    out: dict[str, dict[str, Any]] = {}
    if not isinstance(chats, dict):
        return out
    for cid, entry in chats.items():
        cid_s = str(cid or '').strip()
        if not _CHAT_ID_RE.fullmatch(cid_s) or not isinstance(entry, dict):
            continue
        ts = float(entry.get('time') or 0)
        if ts <= 0 or ts < cur - _CHAT_TTL_SEC:
            continue
        uname = str(entry.get('username') or '').strip().lower()
        if uname and not _USERNAME_RE.fullmatch(uname):
            uname = ''
        out[cid_s] = {
            'chatId': cid_s,
            'username': uname,
            'time': min(cur, ts),
        }
    return out


def _read_state() -> dict[str, Any]:
    path = _cfg_path()
    if not path.is_file():
        return {}
    try:
        data = json.loads(path.read_text(encoding='utf-8'))
        if not isinstance(data, dict):
            return {}
        data['recentChats'] = _prune_chats(data.get('recentChats'))
        return data
    except Exception:
        return {}


def _write_state(data: dict[str, Any]) -> None:
    path = _cfg_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    data = dict(data)
    data['recentChats'] = _prune_chats(data.get('recentChats'))
    raw = json.dumps(data, ensure_ascii=False, indent=2).encode('utf-8')
    tmp = path.with_suffix('.tmp')
    flags = os.O_WRONLY | os.O_CREAT | os.O_TRUNC
    fd = os.open(str(tmp), flags, 0o600)
    try:
        with os.fdopen(fd, 'wb') as f:
            f.write(raw)
    except Exception:
        try:
            tmp.unlink(missing_ok=True)
        except Exception:
            pass
        raise
    os.replace(str(tmp), str(path))
    try:
        os.chmod(str(path), 0o600)
    except Exception:
        pass


def _tg_call(token: str, method: str, *, json_body: dict[str, Any] | None = None,
             files: dict[str, Any] | None = None, data: dict[str, Any] | None = None,
             timeout: int = 15) -> dict[str, Any]:
    url = f'https://api.telegram.org/bot{token}/{method}'
    try:
        if files is not None:
            r = requests.post(url, data=data or {}, files=files, timeout=timeout)
        else:
            r = requests.post(url, json=json_body or {}, timeout=timeout)
        try:
            body = r.json()
        except Exception:
            body = {}
        if not isinstance(body, dict):
            return {'ok': False, 'error_code': r.status_code, 'description': 'Некорректный ответ Telegram'}
        return body
    except requests.Timeout:
        return {'ok': False, 'error_code': 0, 'description': 'delivery_unknown'}
    except requests.RequestException:
        return {'ok': False, 'error_code': 0, 'description': 'Нет связи с серверами Telegram'}


def _friendly_error(res: dict[str, Any]) -> str:
    code = int(res.get('error_code') or 0)
    desc = str(res.get('description') or '').strip()
    low = desc.lower()
    if low == 'delivery_unknown':
        return 'Ответ от Telegram не получен. Сообщение могло быть доставлено — проверьте диалог перед повторной отправкой.'
    if code == 409 or 'webhook' in low:
        return 'У этого бота уже включён webhook на другом сервере. Используйте отдельного бота из @BotFather или отключите webhook.'
    if 'chat not found' in low:
        return 'Telegram не нашёл доступный диалог. Получатель должен написать вам, а бот — получить сообщение.'
    if "can't initiate" in low or 'cannot initiate' in low or 'not have rights to send' in low:
        return 'Telegram не разрешает отправку: проверьте права бота и входящее сообщение в личном чате за последние 24 часа.'
    if 'blocked' in low:
        return 'Получатель запретил сообщения от вас / заблокировал диалог.'
    if 'caption is too long' in low:
        return 'Текст открытки слишком длинный (лимит Telegram — 1024 символа).'
    if 'too many requests' in low:
        return 'Telegram ограничил частоту отправки — подождите немного и повторите.'
    if 'business_connection' in low and ('invalid' in low or 'disabled' in low or 'not found' in low):
        return 'Привязка бота отключена в Telegram. Переподключите бота в настройках Автоматизации чатов / Business.'
    if 'unauthorized' in low or code == 401:
        return 'Токен бота отклонён Telegram. Проверьте токен в @BotFather.'
    if 'premium' in low:
        return 'Telegram запросил дополнительную проверку аккаунта. Убедитесь, что в приложении включена «Автоматизация чатов» (Business Mode у бота).'
    return f'Ошибка Telegram: {desc}' if desc else 'Не удалось выполнить запрос к Telegram.'


def public_state() -> dict[str, Any]:
    with _LOCK:
        st = _read_state()
    token = str(st.get('token') or '')
    has_token = bool(token and _TOKEN_RE.fullmatch(token))
    conn_id = str(st.get('connectionId') or '')
    recent = st.get('recentChats') if isinstance(st.get('recentChats'), dict) else {}
    return {
        'configured': has_token,
        'connected': bool(has_token and conn_id),
        'botUsername': str(st.get('botUsername') or ''),
        'botId': st.get('botId') or None,
        'isPremium': bool(st.get('isPremium')),
        'premiumRequired': False,
        'mode': ('business' if st.get('isPremium') else 'chat_automation') if (has_token and conn_id) else 'none',
        'recentChatsCount': len(recent),
        'lastSyncAt': st.get('lastSyncAt') or None,
        'tokenMasked': _mask_token(token) if has_token else '',
    }


def is_connected() -> bool:
    return bool(public_state().get('connected'))


def _apply_updates(st: dict[str, Any], updates: list[Any]) -> tuple[dict[str, Any], bool]:
    changed = False
    offset = int(st.get('updateOffset') or 0)
    chats = _prune_chats(st.get('recentChats'))
    now = time.time()
    for upd in updates:
        if not isinstance(upd, dict):
            continue
        uid = int(upd.get('update_id') or 0)
        if uid >= offset:
            offset = uid + 1
            changed = True
        bc = upd.get('business_connection')
        if isinstance(bc, dict):
            if bc.get('is_enabled') and bc.get('id'):
                st['connectionId'] = str(bc.get('id'))
                user = bc.get('user') if isinstance(bc.get('user'), dict) else {}
                st['isPremium'] = bool(user.get('is_premium'))
                st['ownerTgId'] = user.get('id') or None
            else:
                st['connectionId'] = ''
                st['isPremium'] = False
            changed = True
        bm = upd.get('business_message')
        if isinstance(bm, dict):
            chat = bm.get('chat') if isinstance(bm.get('chat'), dict) else {}
            sender = bm.get('from') if isinstance(bm.get('from'), dict) else {}
            cid = str(chat.get('id') or '')
            sid = str(sender.get('id') or '')
            conn = str(bm.get('business_connection_id') or '')
            if chat.get('type') == 'private' and cid and sid and cid == sid and _CHAT_ID_RE.fullmatch(cid):
                ts = float(bm.get('date') or now)
                if conn and not st.get('connectionId'):
                    st['connectionId'] = conn
                if ts >= now - _CHAT_TTL_SEC:
                    prev = chats.get(cid)
                    if not prev or float(prev.get('time') or 0) <= ts:
                        uname = str(sender.get('username') or '').strip().lower()
                        if uname and not _USERNAME_RE.fullmatch(uname):
                            uname = ''
                        chats[cid] = {'chatId': cid, 'username': uname, 'time': min(now, ts)}
                        changed = True
    st['updateOffset'] = offset
    st['recentChats'] = chats
    st['lastSyncAt'] = int(now * 1000)
    return st, changed


def connect(token: str) -> tuple[dict[str, Any], int]:
    tok = str(token or '').strip()
    if not _TOKEN_RE.fullmatch(tok):
        return ({
            'ok': False,
            'error': 'bad_token',
            'message': 'Некорректный токен бота. Скопируйте его из @BotFather (формат 123456789:ABC…).',
        }, 400)
    me = _tg_call(tok, 'getMe', timeout=12)
    if not me.get('ok') or not isinstance(me.get('result'), dict):
        return ({'ok': False, 'error': 'telegram_auth', 'message': _friendly_error(me)}, 400)
    bot = me['result']
    if not bot.get('is_bot'):
        return ({'ok': False, 'error': 'not_bot', 'message': 'Указанный токен не принадлежит боту.'}, 400)
    st: dict[str, Any] = {
        'token': tok,
        'botId': bot.get('id'),
        'botUsername': str(bot.get('username') or ''),
        'connectionId': '',
        'isPremium': False,
        'updateOffset': 0,
        'recentChats': {},
        'lastSyncAt': int(time.time() * 1000),
    }
    sync_warning = ''
    upd = _tg_call(tok, 'getUpdates', json_body={
        'timeout': 0,
        'limit': 50,
        'allowed_updates': ['business_connection', 'business_message'],
    }, timeout=12)
    if upd.get('ok') and isinstance(upd.get('result'), list):
        st, _ = _apply_updates(st, upd['result'])
    else:
        sync_warning = _friendly_error(upd)
    with _LOCK:
        _write_state(st)
    pub = public_state()
    msg = (
        f'Бот @{pub["botUsername"]} подключён и готов к отправке (без Telegram Premium).'
        if pub['connected']
        else (
            f'Бот @{pub["botUsername"]} сохранён. Теперь привяжите его в Telegram: '
            'Настройки → Автоматизация чатов (или Telegram Business → Чат-боты) → нажмите «Проверить связь».'
        )
    )
    if sync_warning and not pub['connected']:
        msg = sync_warning
    return ({'ok': True, 'message': msg, 'customBot': pub}, 200)


def sync() -> tuple[dict[str, Any], int]:
    with _LOCK:
        st = _read_state()
    tok = str(st.get('token') or '')
    if not tok or not _TOKEN_RE.fullmatch(tok):
        return ({'ok': False, 'error': 'not_configured', 'message': 'Сначала подключите токен своего бота.'}, 400)
    upd = _tg_call(tok, 'getUpdates', json_body={
        'offset': int(st.get('updateOffset') or 0),
        'timeout': 0,
        'limit': 100,
        'allowed_updates': ['business_connection', 'business_message'],
    }, timeout=15)
    if not upd.get('ok'):
        return ({'ok': False, 'error': 'sync_failed', 'message': _friendly_error(upd), 'customBot': public_state()}, 400)
    updates = upd.get('result') if isinstance(upd.get('result'), list) else []
    with _LOCK:
        st = _read_state()
        st, _ = _apply_updates(st, updates)
        _write_state(st)
    pub = public_state()
    if pub['connected']:
        msg = f'Связь подтверждена (@{pub["botUsername"]}). Активных чатов за 24 ч: {pub["recentChatsCount"]}.'
    else:
        msg = (
            f'Бот @{pub["botUsername"]} пока не привязан в Telegram. '
            'Включите Business Mode в @BotFather и добавьте бота в Настройки → Автоматизация чатов / Telegram Business.'
        )
    return ({'ok': True, 'message': msg, 'customBot': pub}, 200)


def disconnect() -> dict[str, Any]:
    with _LOCK:
        try:
            _cfg_path().unlink(missing_ok=True)
        except Exception:
            pass
    return {'ok': True, 'customBot': public_state()}


def _resolve_chat(recent: dict[str, dict[str, Any]], recipient: str) -> str | None:
    normal = re.sub(r'^(?:https?://)?(?:t\.me|telegram\.me)/', '', recipient.strip(), flags=re.I).rstrip('/')
    if _CHAT_ID_RE.fullmatch(normal):
        return normal if normal in recent else None
    handle = normal.lstrip('@').lower()
    if not _USERNAME_RE.fullmatch(handle):
        return None
    best_id: str | None = None
    best_ts = -1.0
    for cid, entry in recent.items():
        if str(entry.get('username') or '').lower() == handle:
            ts = float(entry.get('time') or 0)
            if ts > best_ts:
                best_ts = ts
                best_id = cid
    return best_id


def send_card(recipient: str, message: str, *, png_b64: str | None = None,
              demo_slug: str | None = None) -> tuple[dict[str, Any], int]:
    rcpt = str(recipient or '').strip()
    msg = str(message or '').strip()
    if not rcpt:
        return ({'ok': False, 'error': 'bad_recipient', 'message': 'Укажите @username или числовой ID личного чата.'}, 400)
    if not msg:
        return ({'ok': False, 'error': 'bad_message', 'message': 'Выберите или напишите шаблон сообщения.'}, 400)
    normal = re.sub(r'^(?:https?://)?(?:t\.me|telegram\.me)/', '', rcpt, flags=re.I).rstrip('/')
    if normal.startswith('+') or re.search(r'[ ()-]', normal):
        return ({
            'ok': False,
            'error': 'phone_not_supported',
            'message': 'Telegram не позволяет боту находить личные чаты по номеру. Укажите @username или ID человека, который написал вам за последние 24 часа.',
        }, 400)

    # Перед отправкой подтягиваем свежие business_connection / business_message.
    sync_res, _ = sync()
    with _LOCK:
        st = _read_state()
    tok = str(st.get('token') or '')
    conn_id = str(st.get('connectionId') or '')
    if not tok or not _TOKEN_RE.fullmatch(tok) or not conn_id:
        detail = sync_res.get('message') if not sync_res.get('ok') else ''
        return ({
            'ok': False,
            'error': 'no_business',
            'message': detail or 'Свой бот не привязан в Telegram (Настройки → Автоматизация чатов / Telegram Business → Чат-боты).',
        }, 403)

    chat_id = _resolve_chat(st.get('recentChats') or {}, rcpt)
    if not chat_id:
        return ({
            'ok': False,
            'error': 'no_recent_business_chat',
            'message': 'Нет входящего сообщения от этого человека за последние 24 часа. Попросите его написать вам и нажмите «Проверить связь».',
        }, 400)

    if png_b64:
        try:
            raw_png = base64.b64decode(png_b64, validate=True)
        except Exception:
            return ({'ok': False, 'error': 'bad_png', 'message': 'Повреждённый файл открытки.'}, 400)
        if not raw_png.startswith(_PNG_MAGIC):
            return ({'ok': False, 'error': 'bad_png', 'message': 'Открытка должна быть в формате PNG.'}, 400)
        if len(msg) > 1024:
            return ({'ok': False, 'error': 'caption_too_long', 'message': 'Текст открытки длиннее 1024 символов. Сократите его.'}, 400)
        res = _tg_call(
            tok,
            'sendPhoto',
            data={'business_connection_id': conn_id, 'chat_id': chat_id, 'caption': msg},
            files={'photo': ('postcard.png', raw_png, 'image/png')},
            timeout=20,
        )
    else:
        slug = str(demo_slug or '').strip()
        if slug and re.fullmatch(r'[A-Za-z0-9_-]{3,48}', slug):
            text = f'{msg}\n\nhttps://fracs.pro/v/{slug}'
        else:
            text = msg
        res = _tg_call(
            tok,
            'sendMessage',
            json_body={'business_connection_id': conn_id, 'chat_id': chat_id, 'text': text},
            timeout=15,
        )

    if res.get('ok'):
        return ({'ok': True, 'via': 'custom_bot'}, 200)
    return ({'ok': False, 'error': str(res.get('description') or 'send_failed'), 'message': _friendly_error(res)}, 200)
