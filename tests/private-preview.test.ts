import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { isPrivatePreviewOwner } from '../server/privatePreview.ts';

test('only the single configured Telegram owner gets preview access', () => {
  assert.equal(isPrivatePreviewOwner(12345, 12345), true);
  assert.equal(isPrivatePreviewOwner(12345, 12346), false);
  assert.equal(isPrivatePreviewOwner(12345, null), false);
  assert.equal(isPrivatePreviewOwner(0, 0), false);
  assert.equal(isPrivatePreviewOwner(Number.NaN, 12345), false);
  assert.equal(isPrivatePreviewOwner(12345, undefined), false);
});
