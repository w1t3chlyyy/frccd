import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import express from 'express';
import { blockLegacyPublication } from '../server/legacyPublicationGuard.ts';

test('legacy publication is unavailable even when the old flag is enabled', async () => {
  const oldFlag = process.env.FRACS_PUBLISH_ENABLED;
  process.env.FRACS_PUBLISH_ENABLED = 'true';
  const app = express();
  blockLegacyPublication(app);
  app.all('/api/app/publish-site', (_req,res) => res.status(200).end('should never run'));
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  try {
    const addr = server.address();
    assert.ok(addr && typeof addr === 'object');
    for (const method of ['POST','GET']) {
      const response: Response = await fetch(`http://127.0.0.1:${addr.port}/api/app/publish-site`, {method});
      assert.equal(response.status, 503);
      assert.equal((await response.json()).error, 'publication_unavailable');
    }
  } finally {
    await new Promise<void>((resolve,reject) => server.close(err => err ? reject(err) : resolve()));
    if (oldFlag === undefined) delete process.env.FRACS_PUBLISH_ENABLED;
    else process.env.FRACS_PUBLISH_ENABLED = oldFlag;
  }
});
