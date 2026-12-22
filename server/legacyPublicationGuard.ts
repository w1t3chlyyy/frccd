import type { Express } from 'express';

// The legacy route has no archive quarantine, malware scan, or owner-only gate.
// Block it independently of deployment flags until a new publication flow is ready.
export function blockLegacyPublication(app: Express): void {
  app.all('/api/app/publish-site', (_req, res) => {
    res.status(503).json({ ok: false, error: 'publication_unavailable', message: 'Публикация пока недоступна.' });
  });
}
