import { recap } from './recap.ts';
import express, { type NextFunction, type Request, type Response } from 'express';
import { attachUser } from './auth.ts';
import { webhookHandler, ensureWebhook } from './bot.ts';
import { ensureOwnerHeartInvoiceOnce } from './gifts.ts';
import { appRouter, demoPage } from './appRoutes.ts';
import { adminRouter } from './adminRoutes.ts';
import { api } from './routes.ts';
import { privateGateway } from './marketGateway.ts';
import { blockLegacyPublication } from './legacyPublicationGuard.ts';
import { csrfGuard, limit, noStoreApi, securityHeaders } from './security.ts';

export function buildApp() {
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use(securityHeaders);

  // Preview must not contact real users, payment providers, Telegram or the production DB.
  // Until a separate test environment is provisioned, all server endpoints are disabled.
  if (process.env.VERCEL_ENV === 'preview') {
    app.use((_req, res) => { res.status(503).json({ error: 'preview_isolated', message: 'Функции сервера отключены в изолированном превью.' }); });
    return app;
  }

  // Vercel может уже прочитать тело запроса сам; тогда повторно парсить поток нельзя (иначе 500).
  app.use((req, _res, next) => {
    try {
      const b = (req as any).body;
      if (b !== undefined && b !== null && typeof b === 'object' && !Buffer.isBuffer(b)) (req as any)._body = true;
      next();
    } catch (e) {
      next(Object.assign(e as Error, { type: 'entity.parse.failed' }));
    }
  });
  // Screenshots are base64 JSON; the binary limit is enforced in the handler.
  app.use('/api/tasks', express.json({ limit: '3mb' }));
  // Открытка передаётся в base64 и может быть больше общего лимита 100 КБ.
  app.use(/^\/api\/app\/cards\/[^/]+\/postcard$/, express.json({ limit: '2100kb' }));
  app.use('/api/app/publish-site', express.json({ limit: '2mb' }));
  app.use('/api/publication/sites', express.json({ limit: '3mb' }));
  app.use('/api/publication/archive-check', express.json({ limit: '3mb' }));
  app.use('/api/market/v1', express.json({ limit: '3mb' }));
  // /api/app/demo принимает страницу видеообзора (до 1,2 МБ) — свой лимит тела, до общего парсера.
  app.use('/api/app/demo', express.json({ limit: '1500kb' }));
  // /api/app/ai принимает правки HTML (до 34К+ символов в UTF-8) и до 3 картинок base64.
  app.use('/api/app/ai', express.json({ limit: '8mb' }));
  app.use(express.json({
    limit: '100kb',
    verify: (req: any, _res, buf) => { req.rawBody = buf; },
  }));

  app.use('/api', async (_req, _res, next) => {
    await ensureOwnerHeartInvoiceOnce().catch(() => {});
    next();
  });
  app.post('/api/bot/webhook', webhookHandler);
  // Демо-страницы видеообзора: только /v/:id (слаг = id демо). Wildcard-субдомены
  // <slug>.fracs.pro не используются — на Vercel Hobby нет wildcard-доменов.
  app.get('/v/:id', demoPage);   // публичная ссылка из QR на открытке
  app.use('/api', noStoreApi);
  app.use('/api/market/v1', (req, res, next) => {
    const origin = req.get('origin');
    if (origin) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      res.setHeader('Vary', 'Origin');
    }
    if (req.method === 'OPTIONS') return res.sendStatus(204);
    next();
  });
  app.use('/api', csrfGuard);
  app.get('/api/year', limit('year', 40, 60000), recap);
  app.use('/api/cities', limit('cities', 60, 60_000));
  app.use('/api/config', limit('config', 60, 60_000));
  // Админ-панель Telegram Mini App (/admin.html): валидация по initData в самом роутере.
  app.use('/api/admin', adminRouter);
  app.use('/api/market/v1', privateGateway);
  // Never allow the older unscanned publication route to bypass the new gate.
  blockLegacyPublication(app);
  // Программа Fracs Parser: ключ, скачивание, проверка лицензии.
  app.use('/api/app', attachUser, appRouter);
  app.use('/api', attachUser, api);
  app.use('/api', (_req, res) => res.status(404).json({ error: 'not_found' }));

  app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
    if (err?.type === 'entity.too.large') return void res.status(413).json({error:'too_large',message:'Превышен размер запроса.'});
    if (err?.type === 'entity.parse.failed') return void res.status(400).json({ error: 'bad_json' });
    console.error(err);
    res.status(500).json({ error: 'server_error' });
  });

  // Самовосстановление Telegram webhook при холодном старте (после деплоя он
  // мог пропасть — из-за этого «ломается» вход через Telegram). Fire-and-forget.
  void ensureWebhook();
  void ensureOwnerHeartInvoiceOnce();

  return app;
}
