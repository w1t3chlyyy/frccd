// Cloudflare Worker. DNS-only records for fracs.pro and www must stay unchanged.
// Serves validated multi-file static sites fetched from the origin API as JSON.
const ORIGIN = 'https://fracs-neon.vercel.app';
const SECURITY = {
  'Content-Security-Policy': "sandbox allow-scripts allow-forms allow-popups; worker-src 'none'; object-src 'none'; base-uri 'none'",
  // Sandboxed documents have an opaque origin. Public modules and fonts need CORS.
  'Access-Control-Allow-Origin': '*',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
};
const BASE64_TO_BYTES = (b64) => {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
};
export default {
  async fetch(request) {
    const url = new URL(request.url), hostname = url.hostname.toLowerCase();
    if (hostname === 'fracs.pro' || hostname === 'www.fracs.pro') return fetch(request);
    const match = /^([a-z0-9](?:[a-z0-9-]{1,46}[a-z0-9]))\.fracs\.pro$/.exec(hostname);
    if (!match || !['GET', 'HEAD'].includes(request.method)) {
      return new Response('Not found', { status: 404, headers: { ...SECURITY, 'Cache-Control': 'no-store' } });
    }
    let assetPath = '';
    try {
      assetPath = decodeURIComponent(url.pathname).replace(/^\/+/, '');
    } catch {
      return new Response('Not found', { status: 404, headers: { ...SECURITY, 'Cache-Control': 'no-store' } });
    }
    if (!assetPath || assetPath.endsWith('/')) assetPath += 'index.html';
    if (assetPath.includes('..') || assetPath.includes('\\') || assetPath.split('/').some((p) => !p || p.startsWith('.'))) {
      return new Response('Not found', { status: 404, headers: { ...SECURITY, 'Cache-Control': 'no-store' } });
    }
    try {
      const target = `${ORIGIN}/api/published-site/${encodeURIComponent(match[1])}?path=${encodeURIComponent(assetPath)}`;
      const upstream = await fetch(target, { headers: { Accept: 'application/json' }, redirect: 'manual' });
      if (upstream.status === 404) {
        return new Response('Сайт недоступен или срок публикации истёк.', {
          status: 404,
          headers: { ...SECURITY, 'Cache-Control': 'no-store', 'Content-Type': 'text/plain; charset=utf-8' },
        });
      }
      if (!upstream.ok) throw new Error('upstream unavailable');
      const data = await upstream.json();
      if (!Number.isFinite(Date.parse(data.expiresAt)) || Date.parse(data.expiresAt) <= Date.now()) {
        return new Response('Срок публикации истёк.', {
          status: 404,
          headers: { ...SECURITY, 'Cache-Control': 'no-store', 'Content-Type': 'text/plain; charset=utf-8' },
        });
      }
      const isHtml = (data.contentType || '').toLowerCase().includes('text/html') || assetPath.toLowerCase().endsWith('.html');
      const cache = isHtml ? 'no-store' : 'public, max-age=60';
      if (typeof data.contentBase64 === 'string') {
        const body = request.method === 'HEAD' ? null : BASE64_TO_BYTES(data.contentBase64);
        return new Response(body, {
          headers: {
            ...SECURITY,
            'Cache-Control': cache,
            'Content-Type': typeof data.contentType === 'string' && data.contentType ? data.contentType : 'application/octet-stream',
          },
        });
      }
      if (typeof data.html === 'string' && assetPath.toLowerCase() === 'index.html') {
        return new Response(request.method === 'HEAD' ? null : data.html, {
          headers: { ...SECURITY, 'Cache-Control': 'no-store', 'Content-Type': 'text/html; charset=utf-8' },
        });
      }
      return new Response('Not found', { status: 404, headers: { ...SECURITY, 'Cache-Control': 'no-store' } });
    } catch {
      return new Response('Сервис временно недоступен.', {
        status: 503,
        headers: { ...SECURITY, 'Cache-Control': 'no-store', 'Content-Type': 'text/plain; charset=utf-8' },
      });
    }
  },
};
