import type { RequestHandler } from 'express';
import { config } from './config.ts';

// The preview is bound to the configured single Telegram owner, never an email,
// a client-provided flag, or a generic staff role. An absent configuration denies all.
export const isPrivatePreviewOwner = (adminId: number, tgId: number | null | undefined): boolean =>
  Number.isSafeInteger(adminId) && adminId > 0 && tgId === adminId;

export const requirePrivatePreviewOwner: RequestHandler = (req, res, next) => {
  if (!isPrivatePreviewOwner(config.adminTgId, req.user?.tgId)) {
    res.status(404).json({ error: 'not_found' });
    return;
  }
  next();
};
