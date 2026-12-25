import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { parseCooldownHours } from '../server/parseCooldown.ts';
import { claimParseSlot, finishParseSlot } from '../server/db.ts';

test('tier cooldowns including legacy plans', () => {
  assert.equal(parseCooldownHours('start'), 6);
  assert.equal(parseCooldownHours('pro'), 3);
  assert.equal(parseCooldownHours('ultra'), 1);
  assert.equal(parseCooldownHours('business'), 0);
  assert.equal(parseCooldownHours(null), 6);
  assert.equal(parseCooldownHours('month'), 6);
});

test('memory slots honor tier changes, failures and stale finish', async () => {
  const originalNow = Date.now;
  let now = 100000000;
  Date.now = () => now;
  try {
    const id = randomUUID(), a = randomUUID(), b = randomUUID(), u = randomUUID();
    assert.equal(await claimParseSlot(id, a, 'start'), true);
    assert.equal(await claimParseSlot(id, b, 'start'), false);
    now += 3*3600_000;
    assert.equal(await claimParseSlot(id, b, 'pro'), true);
    assert.equal(await finishParseSlot(id, a, false), false);
    assert.equal(await claimParseSlot(id, randomUUID(), 'pro'), false);
    assert.equal(await finishParseSlot(id, b, false), true);
    assert.equal(await claimParseSlot(id, randomUUID(), 'pro'), true);
    assert.equal(await claimParseSlot(id, randomUUID(), 'ultra'), false);
    now += 3600_000;
    assert.equal(await claimParseSlot(id, u, 'ultra'), true);
    assert.equal(await claimParseSlot(id, randomUUID(), 'ultra'), false);
    assert.equal(await finishParseSlot(id, u, true), true);
    assert.equal(await claimParseSlot(id, randomUUID(), 'business'), true);
    assert.equal(await claimParseSlot(id, randomUUID(), 'business'), true);
    assert.equal(await claimParseSlot(id, randomUUID(), 'start'), false);
  } finally { Date.now = originalNow; }
});
