import type { NextFunction, Request, Response } from 'express';
import { config } from './config.ts';

const CSP = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval' https://telegram.org https://challenges.cloudflare.com",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com data:",
  "img-src 'self' data: blob: https://images.unsplash.com",
  "connect-src 'self' https://challenges.cloudflare.com",
  "frame-src https://challenges.cloudflare.com",
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  'upgrade-insecure-requests',
].join('; ');

export function securityHeaders(_req: Request, res: Response, next: NextFunction) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=()');
  if (config.isProd) {
    res.setHeader('Strict-Transport-Security', 'max-age=63072000; includeSubDomains');
    res.setHeader('Content-Security-Policy', CSP);
  }
  next();
}

export const noStoreApi = (_req: Request, res: Response, next: NextFunction) => {
  res.setHeader('Cache-Control', 'no-store');
  next();
};

/** CSRF: изменяющие запросы принимаем только со своего origin. Вебхуки (Telegram, CryptoBot, xRocket, cron, программа) Origin не шлют. */
const SAFE = new Set(['GET', 'HEAD', 'OPTIONS']);
const allowed = new Set(
  [config.appUrl, ...(process.env.EXTRA_ORIGINS || '').split(',')].map((s) => s.trim()).filter(Boolean).map((u) => { try { return new URL(u).origin; } catch { return ''; } }),
);
export function csrfGuard(req: Request, res: Response, next: NextFunction) {
  // The OpenAI-compatible gateway is authenticated exclusively by a Fracs Bearer key.
  // Do not require a browser Origin there: server-side SDKs usually omit it and
  // browser clients may legitimately call the gateway from another origin.
  if (req.path.startsWith('/market/v1') && /^Bearer fracs_live_[A-Za-z0-9_-]{43}$/.test(req.get('authorization') || '')) return next();
  if (SAFE.has(req.method)) return next();
  const origin = req.get('origin');
  const host = String(req.get('host') || '');
  let originHost = '';
  if (origin) {
    try { originHost = new URL(origin).host; } catch { originHost = ''; }
  }
  const hasExplicitHost = Boolean(process.env.APP_URL || process.env.VERCEL_URL || process.env.VERCEL_PROJECT_PRODUCTION_URL);
  const sameHost = !!origin && (
    (origin === `${req.protocol}://${host}` && config.allowedHosts.includes(host)) ||
    (!hasExplicitHost && !!host && originHost === host)
  );
  if (origin ? !(sameHost || allowed.has(origin)) : req.get('sec-fetch-site') === 'cross-site') {
    return void res.status(403).json({ error: 'forbidden_origin' });
  }
  next();
}

/** Дешёвый in-memory лимитер для публичных ручек (основная защита от DDoS — Vercel Firewall). */
const hits = new Map<string, { n: number; reset: number }>();
export const limit = (name: string, max: number, windowMs: number) => (req: Request, res: Response, next: NextFunction) => {
  const now = Date.now();
  if (hits.size > 20_000) for (const [k, v] of hits) if (v.reset < now) hits.delete(k);
  const key = `${name}:${req.ip}`;
  const e = hits.get(key);
  if (!e || e.reset < now) { hits.set(key, { n: 1, reset: now + windowMs }); return next(); }
  if (++e.n > max) return void res.status(429).json({ error: 'rate_limited' });
  next();
};
