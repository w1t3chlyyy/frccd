from __future__ import annotations

import json
import hmac
import os
import re
import secrets
import tempfile
import threading
import webbrowser
from functools import lru_cache
from typing import Any
from urllib.parse import urlsplit

import requests

from ..config import Configuration
from ..logger import logger
from ..paths import data_path
from ..writer import WriterOptions, get_writer
from ..writer.writers import write_multisheet_xlsx
from .. import license as fracs_license
from .history import History
from .job import ParseJob
from . import tg_routes
from . import ai_agent
from . import custom_bot

# Sheet name for documents that carry no district label (manual URLs, etc.).
_DEFAULT_SHEET = 'Прочее'

# Download file names per format.
_DOWNLOAD_NAMES = {'csv': '2gis.csv', 'xlsx': '2gis.xlsx',
                   'json': '2gis.json', 'html': '2gis.html'}
_MAPS_DOMAINS = {
    'ru', 'kz', 'by', 'az', 'kg', 'uz', 'cz', 'eg', 'it', 'sa',
    'com.cy', 'ae', 'cl', 'qa', 'om', 'bh', 'kw', 'iq',
}

# Country code -> human name (for the link generator).
COUNTRIES = {
    'ru': 'Россия', 'kz': 'Казахстан', 'by': 'Беларусь', 'az': 'Азербайджан',
    'kg': 'Киргизия', 'uz': 'Узбекистан', 'cz': 'Чехия', 'eg': 'Египет',
    'it': 'Италия', 'sa': 'Саудовская Аравия', 'cy': 'Кипр', 'ae': 'ОАЭ',
    'cl': 'Чили', 'qa': 'Катар', 'om': 'Оман', 'bh': 'Бахрейн',
    'kw': 'Кувейт', 'iq': 'Ирак',
}


@lru_cache(maxsize=1)
def _load_cities() -> list[dict[str, Any]]:
    with open(data_path() / 'cities.json', 'r', encoding='utf-8') as f:
        return json.load(f)


@lru_cache(maxsize=1)
def _load_districts() -> dict[str, list[str]]:
    """District names keyed by city code (for the generator picker)."""
    try:
        with open(data_path() / 'districts.json', 'r', encoding='utf-8') as f:
            return json.load(f)
    except (OSError, json.JSONDecodeError):
        return {}


@lru_cache(maxsize=1)
def _load_rubrics() -> list[dict[str, Any]]:
    """Flat list of rubrics for the web generator picker."""
    with open(data_path() / 'rubrics.json', 'r', encoding='utf-8') as f:
        rubrics = json.load(f)
    out = []
    for node in rubrics.values():
        # Skip the synthetic root and group headers without a usable label.
        if node.get('code') in (None, '0') or not node.get('label'):
            continue
        out.append({
            'code': node['code'],
            'label': node['label'],
            'is_russian': bool(node.get('isRussian', True)),
            'is_non_russian': bool(node.get('isNonRussian', True)),
        })
    out.sort(key=lambda r: r['label'].lower())
    return out


def _group_by_label(docs: list[Any], labels: Any) -> list[tuple[str, list[Any]]]:
    """Group documents by their district label, preserving first-seen order.

    Documents without a label fall into a single default sheet. Returns a list
    of (sheet_name, docs) pairs.
    """
    labels = list(labels or [])
    labels += [None] * (len(docs) - len(labels))  # tolerate missing/short labels
    order: list[str] = []
    groups: dict[str, list[Any]] = {}
    for doc, label in zip(docs, labels):
        key = label if label else _DEFAULT_SHEET
        if key not in groups:
            groups[key] = []
            order.append(key)
        groups[key].append(doc)
    return [(k, groups[k]) for k in order]


def _labels_from_request(data: dict[str, Any]) -> dict[str, str]:
    """URL -> district label map from the request's `directions` payload."""
    out: dict[str, str] = {}
    for d in (data.get('directions') or []):
        try:
            url = str(d.get('url', '')).strip()
            label = str(d.get('label', '')).strip()
        except (AttributeError, TypeError):
            continue
        if url and label:
            out[url] = label
    return out


def _build_config(data: dict[str, Any]) -> Configuration:
    """Build a Configuration from the web request payload."""
    config = Configuration()
    config.chrome.headless = bool(data.get('headless', True))
    config.parser.max_records = min(50, max(1, int(data.get('max_records', 40))))
    config.writer.csv.clean = bool(data.get('clean', True))

    adv = data.get('advanced', {}) or {}
    if adv:
        config.chrome.disable_images = bool(adv.get('disable_images', config.chrome.disable_images))
        config.chrome.start_maximized = bool(adv.get('start_maximized', config.chrome.start_maximized))
        if adv.get('memory_limit'):
            config.chrome.memory_limit = max(1, int(adv['memory_limit']))
        config.parser.skip_404_response = bool(adv.get('skip_404_response', config.parser.skip_404_response))
        config.parser.delay_between_clicks = max(0, int(adv.get('delay_between_clicks', 0) or 0))
        config.writer.csv.add_rubrics = bool(adv.get('add_rubrics', config.writer.csv.add_rubrics))
        config.writer.csv.add_comments = bool(adv.get('add_comments', config.writer.csv.add_comments))
        config.writer.csv.remove_empty_columns = bool(adv.get('remove_empty_columns', config.writer.csv.remove_empty_columns))
        config.writer.csv.remove_duplicates = bool(adv.get('remove_duplicates', config.writer.csv.remove_duplicates))
        if adv.get('columns_per_entity'):
            config.writer.csv.columns_per_entity = min(5, max(1, int(adv['columns_per_entity'])))
        if adv.get('encoding'):
            config.writer.encoding = str(adv['encoding'])

    f = data.get('filters', {}) or {}
    config.filters.dedup_franchises = bool(f.get('dedup_franchises'))
    config.filters.dedup_across_niches = bool(f.get('dedup_across_niches', True))
    config.filters.require_phone = bool(f.get('require_phone'))
    # require_whatsapp — старый ключ из сохранённых настроек, читаем как Telegram
    config.filters.require_telegram = bool(f.get('require_telegram') or f.get('require_whatsapp'))
    config.filters.require_social = bool(f.get('require_social'))
    config.filters.require_email = bool(f.get('require_email'))
    config.filters.require_website = bool(f.get('require_website'))
    config.filters.require_no_website = bool(f.get('require_no_website')) and not config.filters.require_website
    config.filters.min_rating = float(f.get('min_rating', 0) or 0)
    config.filters.min_reviews = int(f.get('min_reviews', 0) or 0)
    return config


def create_app():
    """Create the Flask app for the dashboard. Requires the `web` extra."""
    try:
        from flask import Flask, jsonify, request, send_file, send_from_directory
    except ImportError as e:  # pragma: no cover
        raise ImportError(
            'Для веб-интерфейса нужен Flask. Установите: pip install "parser-2gis[web]"'
        ) from e

    static_dir = os.path.join(os.path.dirname(__file__), 'static')
    app = Flask(__name__, static_folder=static_dir, static_url_path='/static')
    job = ParseJob()
    trial_jobs: dict[str, ParseJob] = {}
    trial_jobs_lock = threading.Lock()
    history = History()

    def _worker_authorized() -> bool:
        token = os.environ.get('MAPS_WORKER_TOKEN', '')
        supplied = request.headers.get('Authorization', '')
        # Сравниваем байты: не-ASCII в заголовке Authorization иначе даёт TypeError.
        return bool(token and hmac.compare_digest(supplied.encode(), f'Bearer {token}'.encode()))

    def _city_keys(urls: list[str]) -> set[str] | None:
        keys = set()
        for value in urls:
            try:
                parsed = urlsplit(value)
                host = (parsed.hostname or '').lower()
                parts = [part for part in parsed.path.split('/') if part]
            except ValueError:
                return None
            domain = host[len('2gis.'):] if host.startswith('2gis.') else ''
            if domain not in _MAPS_DOMAINS or len(parts) < 3 or parts[1] != 'search':
                return None
            keys.add(f'{host}:{parts[0].lower()}')
        return keys

    def _export_send(docs, writer_opts: WriterOptions, fmt: str, labels=None):
        """Write `docs` to a temp file in `fmt` and send it as a download.

        When district `labels` split the documents into two or more groups, XLSX
        exports place each district on its own worksheet.
        """
        tmp_dir = tempfile.mkdtemp(prefix='p2gis_web_')
        out_path = os.path.join(tmp_dir, _DOWNLOAD_NAMES[fmt])

        groups = _group_by_label(docs, labels)
        # Split into per-district sheets whenever any district label is present,
        # even for a single district (so a partial run still names its sheet).
        has_district = any(name != _DEFAULT_SHEET for name, _ in groups)
        if fmt == 'xlsx' and has_district:
            write_multisheet_xlsx(out_path, groups, writer_opts)
        else:
            with get_writer(out_path, fmt, writer_opts) as writer:
                for doc in docs:
                    writer.write(doc)
        return send_file(out_path, as_attachment=True, download_name=_DOWNLOAD_NAMES[fmt])

    @app.before_request
    def _local_guard():
        # Локальный дашборд открыт только с 127.0.0.1/localhost; /api/internal/trial/*
        # обращается воркер за reverse proxy со своим Bearer-токеном — их не трогаем.
        if request.path.startswith('/api/internal/trial/'):
            return None
        host = (request.host or '').rsplit(':', 1)[0].lower()
        if host not in ('127.0.0.1', 'localhost'):
            return jsonify({'ok': False, 'error': 'bad_host'}), 403   # DNS-rebinding
        if request.method not in ('GET', 'HEAD', 'OPTIONS'):
            origin = request.headers.get('Origin')
            if origin and urlsplit(origin).netloc != request.host:
                return jsonify({'ok': False, 'error': 'bad_origin'}), 403   # CSRF
            if request.headers.get('Sec-Fetch-Site') == 'cross-site':
                return jsonify({'ok': False, 'error': 'bad_origin'}), 403
        return None

    # ── Лицензия Fracs: без активной подписки и актуальной версии API дашборда закрыт ──
    @app.before_request
    def _license_gate():
        path = request.path
        if path.startswith('/api/internal/trial/'):
            return None
        # Статус лицензии и тарифы открыты, чтобы показать окно входа/обновления/оплаты.
        if path.startswith('/api/license') or path.startswith('/api/plans'):
            return None
        if path.startswith('/api/'):
            st = fracs_license.check()
            if st.get('update_required'):
                return jsonify({'ok': False, 'error': 'update_required',
                                'message': 'Вышло обновление программы. Скачайте новую версию — все данные сохранятся.',
                                'latest_version': st.get('latest_version', ''),
                                'download_url': st.get('download_url', '')}), 426
            if path == '/api/ai/providers':
                return None
            if not st.get('ok'):
                return jsonify({'ok': False, 'error': 'license'}), 402
        return None

    @app.after_request
    def _headers(resp):
        resp.headers['X-Content-Type-Options'] = 'nosniff'
        resp.headers['X-Frame-Options'] = 'DENY'
        resp.headers['Referrer-Policy'] = 'no-referrer'
        return resp

    @app.route('/api/license', methods=['GET'])
    def license_status():
        return jsonify(fracs_license.check())

    @app.route('/api/license', methods=['POST'])
    def license_activate():
        data = request.get_json(force=True, silent=True) or {}
        return jsonify(fracs_license.activate(str(data.get('key', ''))))

    @app.route('/api/license', methods=['DELETE'])
    def license_reset():
        fracs_license.reset()
        return jsonify({'ok': True})

    # ── Подписки: 3 тарифа + продление. Прокси к /api/config сайта Fracs, fallback на встроенные.
    _FALLBACK_PLANS = [
        {'id': 'start', 'title': 'Start', 'days': 30, 'priceRub': 1800,
         'badge': '', 'description': 'Парсинг Telegram и карт 2ГИС/Яндекс, База карточек, выгрузки CSV/HTML.'},
        {'id': 'pro', 'title': 'PRO', 'days': 30, 'priceRub': 2700,
         'badge': 'Владельцы + Обучение',
         'description': 'Всё из «Start» + поиск владельцев, обучение, генератор фраз FracsAI (без API), AI-агент и «собрать макет» (свой API), XLSX/JSON.'},
        {'id': 'ultra', 'title': 'Ultra', 'days': 30, 'priceRub': 4500,
         'badge': 'Максимум',
         'description': 'Всё из «PRO» + встроенный Fracs AI (без своего ключа) и рассылка открыток в Telegram Business.'},
    ]

    @app.route('/api/plans')
    def api_plans():
        site = fracs_license._site()
        if site:
            try:
                r = requests.get(site + '/api/plans', timeout=8)
                if r.ok:
                    data = r.json()
                    plans = data.get('plans') or []
                    if plans:
                        return jsonify({'ok': True, 'plans': plans, 'site': site})
            except Exception:
                pass
        return jsonify({'ok': True, 'plans': _FALLBACK_PLANS,
                        'site': site or ''})

    @app.route('/')
    def index():
        return send_from_directory(static_dir, 'index.html')

    @app.route('/api/start', methods=['POST'])
    def api_start():
        if not fracs_license.check(force=True).get('ok'):
            return jsonify({'ok': False, 'error': 'license'}), 402
        data = request.get_json(force=True, silent=True) or {}
        urls = [u.strip() for u in (data.get('urls') or []) if u and u.strip()]
        if not urls:
            return jsonify({'ok': False, 'error': 'Не указаны ссылки'}), 400
        city_keys = _city_keys(urls)
        if city_keys is None:
            return jsonify({'ok': False, 'error': 'Укажите корректные ссылки поиска 2ГИС'}), 400
        if len(city_keys) > 3:
            return jsonify({'ok': False, 'error': 'За один запуск можно выбрать не более 3 городов'}), 400
        if job.running:
            return jsonify({'ok': False, 'error': 'Парсинг уже запущен'}), 409
        try:
            config = _build_config(data)
        except Exception as e:
            logger.error('Не удалось подготовить парсинг: %s', e)
            return jsonify({'ok': False, 'error': str(e)}), 400
        cooldown = fracs_license.claim_parse_slot()
        if not cooldown.get('ok'):
            return jsonify({
                'ok': False,
                'error': cooldown.get('error', 'cooldown'),
                'message': cooldown.get('message', 'Повторный парсинг доступен через 6 часов.'),
            }), int(cooldown.get('status', 429))
        try:
            job.start(config, urls, _labels_from_request(data), parse_slot=cooldown)
        except RuntimeError as e:
            fracs_license.finish_parse_slot(cooldown, False)
            return jsonify({'ok': False, 'error': str(e)}), 409
        except Exception as e:
            fracs_license.finish_parse_slot(cooldown, False)
            logger.error('Не удалось запустить парсинг: %s', e)
            return jsonify({'ok': False, 'error': str(e)}), 400
        return jsonify({'ok': True})

    @app.route('/api/yandex', methods=['POST'])
    def api_yandex():
        """Second pass: enrich collected records from Yandex Maps (no API)."""
        if not fracs_license.check(force=True).get('ok'):
            return jsonify({'ok': False, 'error': 'license'}), 402
        data = request.get_json(force=True, silent=True) or {}
        try:
            config = _build_config(data)
            only_missing = bool(data.get('only_missing', True))
            remove_with_site = bool(data.get('remove_with_website', True))
            remove_nf = bool(data.get('remove_not_found', False))
            hid = data.get('history_id')
            if hid:
                docs = history.docs(str(hid))
                if not docs:
                    return jsonify({'ok': False, 'error': 'Запись истории не найдена'}), 404
                try:
                    config.writer = WriterOptions(**history.writer_options(str(hid)))
                except Exception:
                    pass
                job.start_yandex(config, only_missing, remove_with_site, remove_nf, docs=docs,
                                 labels=history.labels(str(hid)), urls=[])
            else:
                job.start_yandex(config, only_missing, remove_with_site, remove_nf)
        except RuntimeError as e:
            return jsonify({'ok': False, 'error': str(e)}), 409
        except Exception as e:
            logger.error('Не удалось запустить Яндекс Карты: %s', e)
            return jsonify({'ok': False, 'error': str(e)}), 400
        return jsonify({'ok': True})

    @app.route('/api/owners', methods=['POST'])
    def api_owners():
        """Third pass: look up company owners (director / ИП) in open registries."""
        lic = fracs_license.check(force=True)
        if not lic.get('ok'):
            return jsonify({'ok': False, 'error': 'license'}), 402
        if 'owners' not in (lic.get('features') or []):
            return jsonify({'ok': False, 'error': 'feature_required',
                            'message': 'Поиск владельцев доступен на тарифах PRO и Ultra.'}), 402
        data = request.get_json(force=True, silent=True) or {}
        try:
            config = _build_config(data)
            only_missing = bool(data.get('only_missing', True))
            hid = data.get('history_id')
            if hid:
                docs = history.docs(str(hid))
                if not docs:
                    return jsonify({'ok': False, 'error': 'Запись истории не найдена'}), 404
                try:
                    config.writer = WriterOptions(**history.writer_options(str(hid)))
                except Exception:
                    pass
                job.start_owners(config, only_missing, docs=docs, labels=history.labels(str(hid)))
            else:
                job.start_owners(config, only_missing)
        except RuntimeError as e:
            return jsonify({'ok': False, 'error': str(e)}), 409
        except Exception as e:
            return jsonify({'ok': False, 'error': str(e)}), 400
        return jsonify({'ok': True})

    @app.route('/api/open', methods=['POST'])
    def api_open():
        """Открывает ссылку в браузере по умолчанию: работает даже если браузер/Excel блокирует переход."""
        url = str((request.get_json(force=True, silent=True) or {}).get('url', '')).strip()
        if len(url) > 2000 or not re.match(r'^https?://', url, re.I):
            return jsonify({'ok': False}), 400
        return jsonify({'ok': bool(webbrowser.open(url))})

    @app.route('/api/training', methods=['GET'])
    def api_training():
        """Раздел «Обучение»: проксирует к сайту /api/app/training с ключом лицензии.
        Доступен только на тарифе с features.training (PRO)."""
        lic = fracs_license.check()
        if not lic.get('ok'):
            return jsonify({'ok': False, 'error': 'license'}), 402
        if 'training' not in (lic.get('features') or []):
            return jsonify({'ok': False, 'error': 'feature_required',
                            'message': 'Раздел «Обучение» доступен на тарифах PRO и Ultra.'}), 402
        res = fracs_license.app_fetch('/api/app/training')
        if not res.get('ok'):
            return jsonify({'ok': False, 'error': res.get('error') or 'offline',
                            'message': 'Не удалось загрузить уроки. Проверьте подключение.'}), 502
        return jsonify({'ok': True, 'lessons': res.get('lessons') or []})

    # ── База: сохранённые карточки + отправка открыток через Telegram Business ──
    # Прокси к /api/app/cards и /api/app/business/state сайта Fracs с ключом лицензии.
    # Старт — только сохранение; PRO — видно владельцев (сервер сам фильтрует owner в data)
    # и кнопка «собрать макет» (сборка только через СВОЙ API-ключ — /api/ai/start требует
    # ключ для не-Fracs провайдеров); Ultra — то же на встроенном Fracs AI + после сборки
    # «отправить открытку» через бизнес-бота.

    _CARD_ID_RE = re.compile(r'^[A-Za-z0-9_-]{1,64}$')

    def _proxy_resp(res: Any):
        st_code = res.get('status') if isinstance(res, dict) else None
        if isinstance(st_code, int) and 400 <= st_code < 600 and not res.get('ok'):
            return jsonify(res), st_code
        return jsonify(res)

    @app.route('/api/cards', methods=['GET'])
    def api_cards_list():
        """Список карточек пользователя (База)."""
        return _proxy_resp(fracs_license.app_fetch('/api/app/cards', method='GET'))

    @app.route('/api/cards', methods=['POST'])
    def api_cards_save():
        """Сохранить карточку в Базу. Тело: {data: {name, address, contacts, owner, ...}}.
        Start — после 2ГИС (url) + Яндекс Карты (ymaps); PRO/Ultra — + владельцы (owner)."""
        lic = fracs_license.check()
        if not lic.get('ok'):
            return jsonify({'ok': False, 'error': 'license'}), 402
        feats = [str(f).lower() for f in (lic.get('features') or [])]
        has_owners = 'owners' in feats
        data = request.get_json(force=True, silent=True) or {}
        rec = dict(data.get('data') or {})
        owner = rec.get('owner') or {}
        if not (rec.get('url') and rec.get('ymaps')):
            return jsonify({'ok': False, 'error': 'full_parse_required',
                            'message': 'В Базу можно добавлять карточки только после парсинга '
                                       '2ГИС и Яндекс Карт.'}), 400
        if has_owners and not (owner.get('name') or owner.get('phone') or owner.get('email') or owner.get('inn')):
            return jsonify({'ok': False, 'error': 'full_parse_required',
                            'message': 'В Базу можно добавлять карточки только после полного '
                                       'парсинга: 2ГИС + Яндекс Карты + владельцы.'}), 400
        if not has_owners:
            rec.pop('owner', None)
        payload = dict(data, data=rec)
        return _proxy_resp(fracs_license.app_fetch('/api/app/cards', payload=payload))

    @app.route('/api/cards/<card_id>', methods=['DELETE'])
    def api_cards_delete(card_id):
        """Удалить карточку из Базы."""
        if not _CARD_ID_RE.fullmatch(card_id or ''):
            return jsonify({'ok': False, 'error': 'bad_card_id'}), 400
        return _proxy_resp(fracs_license.app_fetch(f'/api/app/cards/{card_id}', method='DELETE'))

    @app.route('/api/cards/<card_id>/postcard', methods=['POST'])
    def api_cards_postcard(card_id):
        """Загрузить открытку (base64 PNG) к карточке — после сборки макета AI-агентом.
        Тело: {png: base64, demoSlug?: string}. Доступно на PRO и Ultra."""
        if not _CARD_ID_RE.fullmatch(card_id or ''):
            return jsonify({'ok': False, 'error': 'bad_card_id'}), 400
        data = request.get_json(force=True, silent=True) or {}
        return _proxy_resp(fracs_license.app_fetch(f'/api/app/cards/{card_id}/postcard', payload=data))

    def _has_ultra_broadcast() -> tuple[bool, Any]:
        lic = fracs_license.check()
        if not lic.get('ok'):
            return False, (jsonify({'ok': False, 'error': 'license'}), 402)
        feats = [str(f).lower() for f in (lic.get('features') or [])]
        if 'tg_broadcast' not in feats and 'business' not in feats:
            return False, (jsonify({'ok': False, 'error': 'ultra_required',
                                    'message': 'Telegram-рассылка и отправка открыток доступны только на тарифе Ultra.'}), 403)
        return True, None

    @app.route('/api/cards/<card_id>/send', methods=['POST'])
    def api_cards_send(card_id):
        """Отправить открытку через подключённого бота (без требования TG Premium).
        Если подключён свой бот (@BotFather), отправка идёт напрямую через него;
        иначе — через встроенного бота Fracs. Тело: {recipient, message, mode?}."""
        if not _CARD_ID_RE.fullmatch(card_id or ''):
            return jsonify({'ok': False, 'error': 'bad_card_id'}), 400
        ok_u, err_u = _has_ultra_broadcast()
        if not ok_u:
            return err_u
        data = request.get_json(force=True, silent=True) or {}
        want_mode = str(data.get('mode') or '').strip().lower()
        if want_mode != 'fracs' and custom_bot.is_connected():
            pc = fracs_license.app_fetch(f'/api/app/cards/{card_id}/postcard', method='GET')
            png_b64 = pc.get('png') if isinstance(pc, dict) and pc.get('ok') else None
            demo_slug = pc.get('demoSlug') if isinstance(pc, dict) and pc.get('ok') else None
            res, code = custom_bot.send_card(
                str(data.get('recipient') or ''),
                str(data.get('message') or ''),
                png_b64=png_b64,
                demo_slug=demo_slug,
            )
            return jsonify(res), code
        return _proxy_resp(fracs_license.app_fetch(f'/api/app/cards/{card_id}/send', payload=data))

    @app.route('/api/cards/send-report', methods=['POST'])
    def api_cards_send_report():
        """Отчёт о массовой рассылке — сообщением в бота пользователя (Ultra).
        Тело: {total, sent, failed: [{name, reason}]}."""
        ok_u, err_u = _has_ultra_broadcast()
        if not ok_u:
            return err_u
        data = request.get_json(force=True, silent=True) or {}
        return _proxy_resp(fracs_license.app_fetch('/api/app/cards/send-report', payload=data))

    @app.route('/api/business/state', methods=['GET'])
    def api_business_state():
        """Статус подключения бота (Fracs + свой @BotFather бот, TG Premium не требуется)."""
        remote = fracs_license.app_fetch('/api/app/business/state', method='GET')
        cb = custom_bot.public_state()
        lic = fracs_license.check()
        feats = [str(f).lower() for f in (lic.get('features') or [])]
        has_ultra = ('tg_broadcast' in feats) or ('business' in feats)
        if not isinstance(remote, dict) or not remote.get('ok'):
            return jsonify({
                'ok': True,
                'connected': bool(cb.get('connected')),
                'fracsConnected': False,
                'isPremium': bool(cb.get('isPremium')),
                'premiumRequired': False,
                'mode': cb.get('mode') or 'none',
                'botUsername': '',
                'hasUltra': has_ultra,
                'customBot': cb,
            })
        fracs_connected = bool(remote.get('connected'))
        return jsonify({
            **remote,
            'connected': bool(fracs_connected or cb.get('connected')),
            'fracsConnected': fracs_connected,
            'premiumRequired': False,
            'hasUltra': bool(remote.get('hasUltra') or has_ultra),
            'customBot': cb,
        })

    @app.route('/api/business/custom-bot', methods=['GET'])
    def api_custom_bot_state():
        return jsonify({'ok': True, 'customBot': custom_bot.public_state()})

    @app.route('/api/business/custom-bot', methods=['POST'])
    def api_custom_bot_connect():
        ok_u, err_u = _has_ultra_broadcast()
        if not ok_u:
            return err_u
        data = request.get_json(force=True, silent=True) or {}
        res, code = custom_bot.connect(str(data.get('token') or ''))
        return jsonify(res), code

    @app.route('/api/business/custom-bot/sync', methods=['POST'])
    def api_custom_bot_sync():
        ok_u, err_u = _has_ultra_broadcast()
        if not ok_u:
            return err_u
        res, code = custom_bot.sync()
        return jsonify(res), code

    @app.route('/api/business/custom-bot', methods=['DELETE'])
    def api_custom_bot_disconnect():
        return jsonify(custom_bot.disconnect())

    @app.route('/api/stop', methods=['POST'])
    def api_stop():
        job.stop()
        return jsonify({'ok': True})

    @app.route('/api/clear', methods=['POST'])
    def api_clear():
        return jsonify({'ok': job.clear()})

    @app.route('/api/status')
    def api_status():
        cursor = request.args.get('cursor', default=0, type=int)
        logs = job.logs[cursor:]
        return jsonify({
            'status': job.status,
            'running': job.running,
            'count': job.count,
            'error': job.error,
            'logs': logs,
            'cursor': cursor + len(logs),
        })

    @app.route('/api/results')
    def api_results():
        return jsonify({'records': job.results()})

    @app.route('/api/internal/trial/health')
    def api_trial_health():
        if not _worker_authorized():
            return jsonify({'ok': False, 'error': 'unauthorized'}), 401
        return jsonify({'ok': True})

    @app.route('/api/internal/trial/jobs', methods=['POST'])
    def api_trial_start():
        if not _worker_authorized():
            return jsonify({'ok': False, 'error': 'unauthorized'}), 401
        data = request.get_json(force=True, silent=True) or {}
        urls = [str(u).strip() for u in (data.get('urls') or []) if str(u).strip()]
        if not urls:
            return jsonify({'ok': False, 'error': 'Не указаны ссылки'}), 400
        if len(urls) > 30:
            return jsonify({'ok': False, 'error': 'За один пробный запуск можно передать не более 30 ссылок'}), 400
        city_keys = _city_keys(urls)
        if city_keys is None:
            return jsonify({'ok': False, 'error': 'Укажите корректные ссылки поиска 2ГИС'}), 400
        if len(city_keys) > 3:
            return jsonify({'ok': False, 'error': 'За один запуск можно выбрать не более 3 городов'}), 400
        with trial_jobs_lock:
            if any(existing.running for existing in trial_jobs.values()):
                return jsonify({'ok': False, 'error': 'Парсер уже занят другим заданием'}), 409
            try:
                max_records = min(60, max(1, int(data.get('max_records', 20))))
                config = _build_config({**data, 'max_records': max_records, 'headless': True})
                config.filters.require_website = False
                if data.get("auto_yandex") is not True:
                    config.filters.require_no_website = True
                trial_job = ParseJob()
                job_id = secrets.token_urlsafe(24)
                trial_job.start(config, urls, _labels_from_request(data), require_license=False, save_history=False,
                                auto_yandex=data.get("auto_yandex") is True,
                                max_accepted=25 if data.get("auto_yandex") is True else None)
                trial_jobs[job_id] = trial_job
                completed = [key for key, existing in trial_jobs.items() if not existing.running and key != job_id]
                for key in completed[:-9]:
                    del trial_jobs[key]
            except RuntimeError as e:
                return jsonify({'ok': False, 'error': str(e)}), 409
            except Exception as e:
                logger.error('Не удалось запустить внутренний пробный парсинг: %s', e)
                return jsonify({'ok': False, 'error': str(e)}), 400
        return jsonify({'ok': True, 'jobId': job_id})

    @app.route('/api/internal/trial/jobs/<job_id>')
    def api_trial_status(job_id: str):
        if not _worker_authorized():
            return jsonify({'ok': False, 'error': 'unauthorized'}), 401
        with trial_jobs_lock:
            trial_job = trial_jobs.get(job_id)
        if not trial_job:
            return jsonify({'ok': False, 'error': 'Задание не найдено'}), 404
        payload = {
            'ok': True,
            'status': trial_job.status,
            'running': trial_job.running,
            'count': trial_job.count,
            'error': trial_job.error,
            'logs': trial_job.logs[-100:],
        }
        if trial_job.status in ('done', 'stopped'):
            payload['records'] = trial_job.results()
        return jsonify(payload)

    @app.route('/api/generator')
    def api_generator():
        """Data for the link generator: countries, cities, rubrics."""
        cities = [
            {'name': c['name'], 'code': c['code'], 'domain': c['domain'],
             'country_code': c['country_code']}
            for c in _load_cities()
        ]
        countries = [{'code': k, 'name': v} for k, v in COUNTRIES.items()]
        countries.sort(key=lambda c: c['name'])
        return jsonify({'countries': countries, 'cities': cities,
                        'rubrics': _load_rubrics(), 'districts': _load_districts()})

    @app.route('/api/download')
    def api_download():
        lic = fracs_license.check(force=True)
        if not lic.get('ok'):
            return jsonify({'ok': False, 'error': 'license'}), 402
        fmt = request.args.get('format', 'csv')
        if fmt not in _DOWNLOAD_NAMES:
            return jsonify({'ok': False, 'error': 'Неизвестный формат'}), 400
        feats = [str(f).lower() for f in (lic.get('features') or [])]
        if fmt in ('xlsx', 'json') and 'export_pro' not in feats:
            return jsonify({'ok': False, 'error': 'pro_required',
                            'message': 'Выгрузка в XLSX и JSON доступна на тарифах PRO и Ultra.'}), 403
        if not job.count:
            return jsonify({'ok': False, 'error': 'Нет данных'}), 400

        try:
            assert job.collector is not None
            return _export_send(job.collector.docs, job.collector._options, fmt,
                                job.collector.labels)
        except Exception as e:
            logger.error('Ошибка экспорта: %s', e)
            return jsonify({'ok': False, 'error': str(e)}), 500

    @app.route('/api/history')
    def api_history():
        return jsonify({'items': history.list()})

    @app.route('/api/history/<hid>/results')
    def api_history_results(hid):
        docs = history.docs(hid)
        if docs is None:
            return jsonify({'ok': False, 'error': 'Запись не найдена'}), 404
        return jsonify({'records': history.records(hid)})

    @app.route('/api/history/<hid>/download')
    def api_history_download(hid):
        lic = fracs_license.check(force=True)
        if not lic.get('ok'):
            return jsonify({'ok': False, 'error': 'license'}), 402
        fmt = request.args.get('format', 'csv')
        if fmt not in _DOWNLOAD_NAMES:
            return jsonify({'ok': False, 'error': 'Неизвестный формат'}), 400
        feats = [str(f).lower() for f in (lic.get('features') or [])]
        if fmt in ('xlsx', 'json') and 'export_pro' not in feats:
            return jsonify({'ok': False, 'error': 'pro_required',
                            'message': 'Выгрузка в XLSX и JSON доступна на тарифах PRO и Ultra.'}), 403
        docs = history.docs(hid)
        if not docs:
            return jsonify({'ok': False, 'error': 'Запись не найдена'}), 404
        try:
            opts = WriterOptions(**history.writer_options(hid))
        except Exception:
            opts = WriterOptions()
        try:
            return _export_send(docs, opts, fmt, history.labels(hid))
        except Exception as e:
            logger.error('Ошибка экспорта истории: %s', e)
            return jsonify({'ok': False, 'error': str(e)}), 500

    @app.route('/api/history/merge', methods=['POST'])
    def api_history_merge():
        data = request.get_json(force=True, silent=True) or {}
        ids = [str(i) for i in (data.get('ids') or [])]
        if not ids:
            return jsonify({'ok': False, 'error': 'Не выбраны записи'}), 400
        result = history.merge_and_save(ids)
        if not result:
            return jsonify({'ok': False, 'error': 'Нет данных для объединения'}), 400
        new_id, count = result
        return jsonify({'ok': True, 'id': new_id, 'count': count})

    @app.route('/api/history/<hid>', methods=['DELETE'])
    def api_history_delete(hid):
        return jsonify({'ok': history.delete(hid)})

    tg_routes.register(app)
    # register_send удалён: рассылка открыток больше не входит в продукт.
    ai_agent.register(app, base_url='http://127.0.0.1:8666')
    return app


def _silence_dev_server_banner() -> None:
    """Убирает из консоли баннер Flask/Werkzeug «WARNING: This is a development server…».
    Программа — локальный дашборд на 127.0.0.1, production-сервер ей не нужен."""
    try:
        import flask.cli
        flask.cli.show_server_banner = lambda *a, **k: None
    except Exception:
        pass
    try:
        from werkzeug.serving import BaseWSGIServer
        BaseWSGIServer.log_startup = lambda self: None
    except Exception:
        pass


def run_server(host: str = '127.0.0.1', port: int = 8666, open_browser: bool = True) -> None:
    """Run the dashboard server (blocking)."""
    app = create_app()
    # Refresh the AI-Агент manager with the actual host/port so the QR-encoded
    # preview URL points at this server.
    ai_agent.init_manager(f'http://{host}:{port}')
    url = f'http://{host}:{port}/'
    logger.info('Веб-интерфейс запущен: %s', url)
    if open_browser:
        try:
            webbrowser.open(url)
        except Exception:
            pass
    _silence_dev_server_banner()
    app.run(host=host, port=port, threaded=True, debug=False, use_reloader=False)
