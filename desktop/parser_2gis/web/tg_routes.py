"""Маршруты Telegram-поиска для веб-дашборда программы.

Поиск людей по фразам (/api/tg/search) и XLSX-выгрузка результатов
(/api/tg/export, тарифы PRO и Ultra). Рассылка открыток удалена.
"""
from __future__ import annotations

import os
import tempfile

from .. import tg


def register(app) -> None:
    from flask import jsonify, request

    @app.route('/api/tg/search', methods=['POST'])
    def api_tg_search():
        data = request.get_json(force=True, silent=True) or {}
        phrase = str(data.get('phrase', '')).strip()
        if len(phrase) < 3:
            return jsonify({'ok': False, 'error': 'Опишите, что ищут: например, «нужен сайт»'}), 400
        try:
            days = min(3, max(1, int(data.get('days', 3))))
        except (TypeError, ValueError):
            days = 3
        res = tg.search(phrase[:120], days)
        status = 402 if res.get('error') == 'license' else (200 if res.get('ok') else 502)
        return jsonify(res), status

    @app.route('/api/tg/export', methods=['POST'])
    def api_tg_export():
        """XLSX-таблица из найденных людей (кнопка на вкладке Telegram).
        Тарифы PRO и Ultra; Start — только CSV на клиенте."""
        from flask import send_file

        from .. import license as fracs_license
        try:
            feats = [str(f).lower() for f in (fracs_license.check().get('features') or [])]
        except Exception:
            feats = []
        if not ('owners' in feats or 'ai_provider' in feats or 'fracs_ai' in feats or 'ai' in feats):
            return jsonify({'ok': False, 'error': 'pro_required',
                            'message': 'XLSX-выгрузка доступна на тарифах PRO и Ultra.'}), 403
        data = request.get_json(force=True, silent=True) or {}
        rows = [r for r in (data.get('rows') or []) if isinstance(r, dict)]
        if not rows:
            return jsonify({'ok': False, 'error': 'no_rows'}), 400

        import re as _re
        import xlsxwriter

        def _clean(v: object) -> str:
            s = '' if v is None else str(v)
            # CSV/Formula-injection guard — как в CSV-писателе.
            if _re.match(r'^[=+\-@\t\r]', s):
                s = "'" + s
            return s[:2000]

        cols = [('Username', 'username'), ('Имя', 'name'), ('Чат', 'chat'),
                ('Сообщение', 'text'), ('Дата', 'date'), ('Ссылка', 'link')]
        fd, path = tempfile.mkstemp(suffix='.xlsx')
        os.close(fd)
        wb = xlsxwriter.Workbook(path, {'in_memory': True})
        ws = wb.add_worksheet('Telegram')
        head = wb.add_format({'bold': True, 'bg_color': '#F26522', 'font_color': '#FFFFFF',
                              'border': 1, 'border_color': '#D8D8D8'})
        for c, (title, _k) in enumerate(cols):
            ws.write(0, c, title, head)
            ws.set_column(c, c, min(60, max(12, len(title) + 8)))
        for r, row in enumerate(rows, start=1):
            for c, (_t, key) in enumerate(cols):
                ws.write(r, c, _clean(row.get(key)))
        ws.freeze_panes(1, 0)
        ws.autofilter(0, 0, len(rows), len(cols) - 1)
        wb.close()
        return send_file(path, as_attachment=True, download_name='telegram-leads.xlsx',
                         mimetype='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')


def register_send(app) -> None:
    """Удалено: рассылка открыток из привязанных Telegram-аккаунтов убрана из продукта.
    Оставлена для совместимости импортов — ничего не регистрирует."""
    return None
