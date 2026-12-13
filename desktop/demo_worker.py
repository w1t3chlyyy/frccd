"""Minimal isolated public-facing entry point for the cabinet demo worker."""
import hmac
import os
import re
from parser_2gis.web.server import create_app

app = create_app()
_original_wsgi = app.wsgi_app
_ALLOWED = re.compile(r"^/api/internal/trial/(?:health|jobs(?:/[A-Za-z0-9_-]{1,128})?)$")

def _guard(environ, start_response):
    def reject(status, message):
        body = message.encode('utf-8')
        start_response(status, [('Content-Type', 'text/plain; charset=utf-8'), ('Content-Length', str(len(body))), ('Cache-Control', 'no-store')])
        return [body]
    path = environ.get('PATH_INFO', '')
    if not _ALLOWED.fullmatch(path):
        return reject('404 Not Found', 'Not found')
    token = os.environ.get('MAPS_WORKER_TOKEN', '')
    supplied = environ.get('HTTP_AUTHORIZATION', '')
    if not token or not hmac.compare_digest(supplied.encode('utf-8'), ('Bearer ' + token).encode('utf-8')):
        return reject('401 Unauthorized', 'Unauthorized')
    try:
        size = int(environ.get('CONTENT_LENGTH') or 0)
    except ValueError:
        return reject('400 Bad Request', 'Bad request')
    if size < 0 or size > 16384:
        return reject('413 Payload Too Large', 'Payload too large')
    return _original_wsgi(environ, start_response)

app.wsgi_app = _guard
