"""Проверка лицензии Fracs Parser: программа работает, пока в кабинете Fracs активна подписка.

Ключ лицензии пользователь копирует в кабинете (раздел «Карты 2ГИС» → «Программа») и вводит один раз.
При запуске и каждые 60 секунд программа проверяет подписку на сайте. Все положительные ответы
подписываются Ed25519 с одноразовым nonce и хэшем ключа, а офлайн-кэш допускает работу не дольше
OFFLINE_GRACE_S только по валидной подписи сервера.
"""
from __future__ import annotations

import base64
from datetime import datetime, timezone
import errno
import hashlib
import json
import os
import secrets
import sys
import threading
import time
from typing import Any

from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey
import requests

from .paths import user_path
from .version import version as APP_VERSION

# Подставляется при сборке (см. .github/workflows/build-app.yml); в frozen-сборках env отключён.
_BAKED_SITE_URL = '__FRACS_SITE_URL__'
_BAKED_LICENSE_PUBKEY = '__FRACS_LICENSE_PUBKEY__'

_IS_FROZEN = bool(getattr(sys, 'frozen', False))
SITE_URL = (
    _BAKED_SITE_URL
    if (not _BAKED_SITE_URL.startswith('_' * 2) or _IS_FROZEN)
    else (os.environ.get('FRACS_SITE_URL') or _BAKED_SITE_URL)
)
LICENSE_PUBKEY = (
    _BAKED_LICENSE_PUBKEY
    if (not _BAKED_LICENSE_PUBKEY.startswith('_' * 2) or _IS_FROZEN)
    else (os.environ.get('FRACS_LICENSE_PUBKEY') or _BAKED_LICENSE_PUBKEY)
)

OFFLINE_GRACE_S = 3600
RECHECK_S = 60
def _parse_cooldown_seconds(plan: str | None) -> int:
    # The plan comes from the previously verified license, not user input.
    if plan == 'ultra':
        return 0
    if plan == 'pro':
        return 3 * 60 * 60
    return 6 * 60 * 60  # Start and legacy/unknown plans



def _ver_lt(a: str, b: str) -> bool:
    """True если semver a < b (например '2.0.0' < '2.1.0'). Пустые/нечислительные → False."""
    if not a or not b:
        return False
    try:
        pa = [int(x) for x in a.split('.')]
        pb = [int(x) for x in b.split('.')]
    except ValueError:
        return False
    # Дополняем до одинаковой длины нулями: '2.0' vs '2.0.1' → [2,0,0] vs [2,0,1].
    while len(pa) < len(pb):
        pa.append(0)
    while len(pb) < len(pa):
        pb.append(0)
    return pa < pb


_lock = threading.Lock()
_cache: dict[str, Any] = {'at': 0.0, 'state': None}


def _site() -> str:
    return SITE_URL.rstrip('/') if SITE_URL and not SITE_URL.startswith('_' * 2) else ''


def _pubkey_raw() -> str:
    raw = (LICENSE_PUBKEY or '').strip()
    return '' if (not raw or raw.startswith('_' * 2)) else raw


def _b64url_decode(val: str) -> bytes:
    s = val.strip()
    pad = (-len(s)) % 4
    if pad:
        s += '=' * pad
    return base64.urlsafe_b64decode(s.encode('ascii'))


def _load_pubkey() -> Ed25519PublicKey | None:
    raw = _pubkey_raw()
    if not raw:
        return None
    norm = raw.replace('\\n', '\n').strip()
    try:
        if 'BEGIN PUBLIC KEY' in norm:
            key = serialization.load_pem_public_key(norm.encode('utf-8'))
            return key if isinstance(key, Ed25519PublicKey) else None
        if len(norm) == 64 and all(c in '0123456789abcdefABCDEF' for c in norm):
            return Ed25519PublicKey.from_public_bytes(bytes.fromhex(norm))
        decoded = _b64url_decode(norm.replace('+', '-').replace('/', '_'))
        if len(decoded) == 32:
            return Ed25519PublicKey.from_public_bytes(decoded)
        key = serialization.load_der_public_key(decoded)
        return key if isinstance(key, Ed25519PublicKey) else None
    except Exception:
        return None


def _key_hash(key: str) -> str:
    return hashlib.sha256(key.encode('utf-8')).hexdigest()


def _verify_signed_envelope(
    payload_b64: Any,
    sig_b64: Any,
    key: str,
    expected_nonce: str | None = None,
) -> dict[str, Any] | None:
    pub = _load_pubkey()
    if pub is None:
        return None
    if not isinstance(payload_b64, str) or not isinstance(sig_b64, str):
        return None
    if not payload_b64 or not sig_b64:
        return None
    try:
        payload_ascii = payload_b64.encode('ascii')
        sig_bytes = _b64url_decode(sig_b64)
        pub.verify(sig_bytes, payload_ascii)
        obj = json.loads(_b64url_decode(payload_b64).decode('utf-8'))
    except (InvalidSignature, ValueError, TypeError, UnicodeDecodeError, UnicodeEncodeError):
        return None
    if not isinstance(obj, dict) or obj.get('ok') is not True:
        return None
    if obj.get('keyHash') != _key_hash(key):
        return None
    if expected_nonce is not None and obj.get('nonce') != expected_nonce:
        return None
    issued_at = obj.get('issuedAt')
    if isinstance(issued_at, bool) or not isinstance(issued_at, (int, float)):
        return None
    return obj


def _file():
    d = user_path()
    d.mkdir(parents=True, exist_ok=True)
    return d / 'fracs_license.json'


def _load() -> dict:
    try:
        return json.loads(_file().read_text(encoding='utf-8'))
    except (OSError, ValueError):
        return {}


def _save(data: dict) -> None:
    try:
        _file().write_text(json.dumps(data), encoding='utf-8')
    except OSError:
        pass


def _parse_until(until: Any) -> float | None:
    if not until or not isinstance(until, str):
        return None
    try:
        s = until.strip()
        if s.endswith('Z'):
            s = s[:-1] + '+00:00'
        dt = datetime.fromisoformat(s)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt.timestamp()
    except ValueError:
        return None


def _is_until_active(until: Any, now: float) -> bool:
    ts = _parse_until(until)
    return ts is not None and ts > now


def _verify_online(key: str) -> dict:
    """Проверяет лицензию на сайте и валидирует Ed25519-подпись ответа.

    При сетевой ошибке бросает requests.RequestException.
    """
    nonce = secrets.token_urlsafe(16)
    r = requests.post(
        _site() + '/api/app/verify',
        json={'key': key, 'version': APP_VERSION, 'nonce': nonce},
        timeout=10,
    )
    if r.status_code >= 500:
        raise requests.RequestException(f'HTTP {r.status_code}')
    try:
        res = r.json()
    except ValueError:
        raise requests.RequestException('bad response')
    if not isinstance(res, dict):
        raise requests.RequestException('bad response')
    if not res.get('ok'):
        return res
    payload_b64 = res.get('payload')
    sig_b64 = res.get('sig')
    signed = _verify_signed_envelope(payload_b64, sig_b64, key, expected_nonce=nonce)
    if signed is None:
        return {'ok': False, 'reason': 'bad_signature'}
    return {
        **signed,
        'ok': True,
        '_signed_payload': payload_b64,
        '_sig': sig_b64,
    }


def _abs_download_url(raw: Any) -> str:
    dl = str(raw or '').strip()
    site = _site()
    if dl.startswith(('http://', 'https://')):
        return dl
    if dl.startswith('/') and site:
        return site + dl
    return (site + '/app') if site else ''


def check(force: bool = False) -> dict:
    """Текущее состояние лицензии: {'ok', 'reason', 'until', 'name', 'plan', 'offline', 'site'}."""
    with _lock:
        now = time.time()
        cached = _cache['state']
        if not force and cached and now - _cache['at'] < RECHECK_S:
            # Даже в пределах кэша сразу блокируем, если срок подписки истёк.
            if not cached.get('ok') or _is_until_active(cached.get('until'), now):
                return cached

        data = _load()
        key = data.get('key')
        state: dict[str, Any] = {
            'ok': False,
            'reason': 'no_key',
            'until': None,
            'name': None,
            'plan': None,
            'offline': False,
            'site': _site(),
            'current_version': APP_VERSION,
            'features': [],
        }
        if not _site() or _load_pubkey() is None:
            state['reason'] = 'not_configured'
        elif key:
            try:
                res = _verify_online(key)
                if res.get('ok') and _is_until_active(res.get('until'), now):
                    features = list(res.get('features') or [])
                    saved: dict[str, Any] = {
                        'key': key,
                        'checked_at': now,
                        'signed_payload': res.get('_signed_payload'),
                        'sig': res.get('_sig'),
                    }
                    for field in ('last_parse_at', 'pending_parse_finishes', 'active_parse_slot'):
                        if field in data:
                            saved[field] = data[field]
                    _save(saved)
                    state.update(
                        ok=True,
                        reason='',
                        until=res.get('until'),
                        name=res.get('name'),
                        plan=res.get('plan'),
                        features=features,
                    )
                    # Проверка минимальной версии: если version.py < minVersion — блокировка до обновления.
                    state['latest_version'] = res.get('latestVersion') or ''
                    min_ver = res.get('minVersion') or res.get('min_version')
                    if min_ver and _ver_lt(APP_VERSION, min_ver):
                        state['update_required'] = True
                        state['ok'] = False
                        state['reason'] = 'update_required'
                        state['features'] = []
                        state['latest_version'] = res.get('latestVersion') or res.get('latest_version') or min_ver
                        state['download_url'] = _abs_download_url(res.get('download_url'))
                else:
                    reason = res.get('reason') or 'expired'
                    # Сбрасываем подписанный кэш, но сохраняем сам ключ для expired/update_required/channels_required,
                    # чтобы после продления, подписки на каналы или переустановки новой версии ключ подхватился сам.
                    _save({'key': key} if reason in ('expired', 'update_required', 'channels_required') else {})
                    state.update(reason=reason)
                    # Серверная блокировка устаревшей версии (HTTP 426).
                    if reason == 'update_required':
                        state['update_required'] = True
                        state['latest_version'] = res.get('latest_version') or res.get('latestVersion') or ''
                        state['download_url'] = _abs_download_url(res.get('download_url'))
            except requests.RequestException:
                checked_at = data.get('checked_at')
                try:
                    checked_ts = float(checked_at) if checked_at is not None else None
                except (TypeError, ValueError):
                    checked_ts = None
                signed = _verify_signed_envelope(data.get('signed_payload'), data.get('sig'), key)
                if signed is None:
                    state.update(reason='offline')
                else:
                    until = signed.get('until')
                    issued_at = float(signed['issuedAt'])
                    if not _is_until_active(until, now):
                        state.update(reason='expired')
                    elif (
                        checked_ts is not None
                        and 0 <= now - checked_ts < OFFLINE_GRACE_S
                        and 0 <= now - issued_at < OFFLINE_GRACE_S
                    ):
                        state.update(
                            ok=True,
                            reason='',
                            until=until,
                            name=signed.get('name'),
                            plan=signed.get('plan'),
                            offline=True,
                            features=list(signed.get('features') or []),
                        )
                        state['latest_version'] = signed.get('latestVersion') or ''
                        min_ver = signed.get('minVersion') or signed.get('min_version')
                        cs = _cache.get('state')
                        if min_ver and _ver_lt(APP_VERSION, min_ver):
                            state['update_required'] = True
                            state['ok'] = False
                            state['reason'] = 'update_required'
                            state['features'] = []
                            state['latest_version'] = signed.get('latestVersion') or min_ver
                            state['download_url'] = _abs_download_url('')
                        elif isinstance(cs, dict) and cs.get('update_required'):
                            state['update_required'] = True
                            state['ok'] = False
                            state['reason'] = 'update_required'
                            state['features'] = []
                            state['latest_version'] = cs.get('latest_version', '')
                            state['download_url'] = _abs_download_url(cs.get('download_url'))
                    else:
                        state.update(reason='offline')
        latest = state.get('latest_version')
        state['update_available'] = bool(state.get('ok') and latest and _ver_lt(APP_VERSION, latest))
        _cache.update(at=now, state=state)
        return state


def activate(key: str) -> dict:
    key = (key or '').strip()
    if not key:
        return {'ok': False, 'reason': 'no_key'}
    if not _site() or _load_pubkey() is None:
        return {'ok': False, 'reason': 'not_configured'}
    try:
        res = _verify_online(key)
    except requests.RequestException:
        return {'ok': False, 'reason': 'offline'}
    now = time.time()
    if not res.get('ok') or not _is_until_active(res.get('until'), now):
        reason = res.get('reason') or ('expired' if res.get('ok') else 'invalid')
        # Preserve an expired or outdated key so renewal / reinstall can reuse it.
        _save({'key': key} if reason in ('expired', 'update_required', 'channels_required') else {})
        with _lock:
            _cache.update(at=0.0, state=None)
        result = {'ok': False, 'reason': reason}
        if reason == 'update_required':
            result.update(update_required=True, current_version=APP_VERSION, site=_site(),
                          latest_version=res.get('latest_version') or res.get('latestVersion') or '',
                          download_url=_abs_download_url(res.get('download_url')))
        return result
    saved = {
        'key': key,
        'checked_at': now,
        'signed_payload': res.get('_signed_payload'),
        'sig': res.get('_sig'),
    }
    previous = _load()
    if previous.get('key') == key:
        for field in ('last_parse_at', 'pending_parse_finishes', 'active_parse_slot'):
            if field in previous:
                saved[field] = previous[field]
    _save(saved)
    with _lock:
        _cache.update(at=0.0, state=None)
    return check(force=True)


def _flush_parse_finishes() -> None:
    """Retry outcomes which could not be reported while the app was offline."""
    data = _load()
    key, site = data.get('key'), _site()
    pending = data.get('pending_parse_finishes') or []
    if not key or not site or not isinstance(pending, list):
        return
    still_pending = []
    for item in pending:
        try:
            r = requests.post(site + '/api/app/parse-finish', json={'key': key, **item}, timeout=8)
            # Timeouts, rate limits and server errors are transient.  Never drop
            # an unreported outcome merely because the server throttled us.
            if r.status_code == 429 or r.status_code >= 500:
                still_pending.append(item)
        except requests.RequestException:
            still_pending.append(item)
    latest = _load()
    latest['pending_parse_finishes'] = still_pending
    _save(latest)


def finish_parse_slot(slot: dict, success: bool) -> None:
    """Release an unsuccessful reservation; a successful run retains the 6h limit."""
    if not slot:
        return
    data = _load()
    active = data.get('active_parse_slot') or {}
    if active.get('slot', {}).get('_local_slot_at') == slot.get('_local_slot_at'):
        data.pop('active_parse_slot', None)
    if not success and data.get('last_parse_at') == slot.get('_local_slot_at'):
        previous = slot.get('_previous_parse_at')
        if previous is None:
            data.pop('last_parse_at', None)
        else:
            data['last_parse_at'] = previous
    run_id = slot.get('runId')
    if not run_id:
        _save(data)
        return
    item = {'runId': run_id, 'success': bool(success)}
    pending = data.get('pending_parse_finishes') or []
    pending.append(item)
    data['pending_parse_finishes'] = pending
    _save(data)
    _flush_parse_finishes()


def _recover_abandoned_parse() -> None:
    """A previous app process died before reporting an outcome."""
    active = _load().get('active_parse_slot')
    if not isinstance(active, dict) or not isinstance(active.get('slot'), dict):
        return
    pid = active.get('pid')
    if not isinstance(pid, int) or pid <= 0 or pid == os.getpid():
        return
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        finish_parse_slot(active['slot'], False)
    except OSError as exc:
        if exc.errno == errno.ESRCH:
            finish_parse_slot(active['slot'], False)


def claim_parse_slot() -> dict:
    """Reserve a subscribed Maps parse slot across the website and desktop app."""
    site = _site()
    key = _load().get('key')
    _recover_abandoned_parse()
    _flush_parse_finishes()
    if not site or not key:
        return {
            'ok': False,
            'error': 'license',
            'message': 'Не удалось проверить подписку. Проверьте подключение и ключ лицензии.',
            'status': 503,
        }
    try:
        response = requests.post(site + '/api/app/parse-start', json={'key': key}, timeout=10)
        try:
            result = response.json()
        except ValueError:
            result = {}
        if not isinstance(result, dict):
            result = {}
        result.setdefault('ok', response.ok)
        result.setdefault('error', 'parse_start_failed' if not response.ok else '')
        result.setdefault('message', 'Не удалось запустить парсинг. Попробуйте позже.' if not response.ok else '')
        result['status'] = response.status_code
        if result.get('ok'):
            data = _load()
            stamp = time.time()
            result['_previous_parse_at'] = data.get('last_parse_at')
            result['_local_slot_at'] = stamp
            data['last_parse_at'] = stamp
            data['active_parse_slot'] = {'pid': os.getpid(), 'slot': dict(result)}
            _save(data)
        return result
    except requests.RequestException:
        state = check()
        if state.get('ok') and state.get('offline'):
            data = _load()
            try:
                last_parse_at = float(data.get('last_parse_at', 0))
            except (TypeError, ValueError):
                last_parse_at = 0
            now = time.time()
            cooldown = _parse_cooldown_seconds(state.get('plan'))
            if cooldown and now - last_parse_at < cooldown:
                hours = cooldown // 3600
                return {
                    'ok': False,
                    'error': 'cooldown',
                    'message': f'Следующий парсинг будет доступен через {hours} часов после предыдущего запуска.',
                    'status': 429,
                }
            previous = data.get('last_parse_at')
            data['last_parse_at'] = now
            result = {'ok': True, 'offline': True, 'status': 200, '_local_slot_at': now, '_previous_parse_at': previous}
            data['active_parse_slot'] = {'pid': os.getpid(), 'slot': dict(result)}
            _save(data)
            return result
        return {
            'ok': False,
            'error': 'offline',
            'message': 'Для запуска парсинга требуется подключение к серверу Fracs.',
            'status': 503,
        }


def app_fetch(path: str, payload: dict[str, Any] | None = None, method: str = 'POST') -> dict:
    """HTTP-запрос к эндпоинту сайта /api/app/* с ключом лицензии — для программы
    (База карточек, обучение, отправка открыток). method — POST (по умолчанию), GET, DELETE.
    Ключ шлём и в Authorization: Bearer, и в body.key/params.key (orAuthKey на сервере
    принимает оба). Возвращает JSON ответа; при сбое сети — {'ok': False, 'error': 'offline'}.
    Не кэшируется: запросы тарифицируются на стороне сайта."""
    site = _site()
    key = _load().get('key')
    if not site or not key:
        return {'ok': False, 'error': 'license'}
    headers = {'Authorization': f'Bearer {key}'}
    try:
        if method == 'POST':
            body: dict[str, Any] = {'key': key}
            if payload:
                body.update(payload)
            # sendPhoto может выполняться до 30 с на сервере; короткий таймаут
            # создавал ложную ошибку и риск повторной отправки.
            timeout = 50 if path.endswith('/send') else (40 if path.endswith('/send-report') else 15)
            r = requests.post(site + path, json=body, headers=headers, timeout=timeout)
        elif method == 'DELETE':
            r = requests.delete(site + path, headers=headers, timeout=15)
        else:  # GET
            params = dict(payload or {})
            params['key'] = key
            r = requests.get(site + path, params=params, headers=headers, timeout=15)
        try:
            data = r.json()
        except ValueError:
            data = {'ok': False, 'error': 'bad_response'}
        if isinstance(data, dict):
            data.setdefault('ok', r.ok)
            if not r.ok:
                data.setdefault('status', r.status_code)
        return data
    except requests.RequestException:
        if path.endswith('/send'):
            return {'ok': False, 'error': 'delivery_unknown', 'message': 'Ответ не получен. Сообщение могло быть доставлено — проверьте диалог перед повторной отправкой.'}
        return {'ok': False, 'error': 'offline'}


def reset() -> None:
    try:
        _file().unlink()
    except OSError:
        pass
    with _lock:
        _cache.update(at=0.0, state=None)
