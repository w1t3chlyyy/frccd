// Cloudflare Worker. DNS-only records for fracs.pro and www must stay unchanged.
// The worker serves only single-file static sites and never accepts uploads.
const ORIGIN = 'https://fracs-neon.vercel.app';
const SECURITY = {
  'Content-Security-Policy': "sandbox allow-scripts allow-forms allow-popups; worker-src 'none'; object-src 'none'; base-uri 'none'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
  'Cache-Control': 'no-store',
};
export default {
  async fetch(request) {
    const url = new URL(request.url), hostname = url.hostname.toLowerCase();
    if (hostname === 'fracs.pro' || hostname === 'www.fracs.pro') return fetch(request);
    const match = /^([a-z0-9](?:[a-z0-9-]{1,46}[a-z0-9]))\.fracs\.pro$/.exec(hostname);
    if (!match || !['GET', 'HEAD'].includes(request.method) || !['/', '/index.html'].includes(url.pathname)) return new Response('Not found', {status:404,headers:SECURITY});
    try {
      const upstream = await fetch(`${ORIGIN}/api/published-site/${encodeURIComponent(match[1])}`, {headers:{Accept:'application/json'},redirect:'manual'});
      if(upstream.status===404) return new Response('Сайт недоступен или срок публикации истёк.',{status:404,headers:{...SECURITY,'Content-Type':'text/plain; charset=utf-8'}});
      if(!upstream.ok) throw new Error('upstream unavailable');
      const data = await upstream.json();
      if(typeof data.html!=='string' || !data.expiresAt || Date.parse(data.expiresAt)<=Date.now()) return new Response('Срок публикации истёк.',{status:404,headers:SECURITY});
      return new Response(request.method==='HEAD'?null:data.html,{headers:{...SECURITY,'Content-Type':'text/html; charset=utf-8'}});
    } catch { return new Response('Сервис временно недоступен.',{status:503,headers:SECURITY}); }
  }
};
