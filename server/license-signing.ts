import crypto from 'node:crypto';

function privateKey(value: string): crypto.KeyObject {
  const raw = value.trim().replace(/\\n/g, '\n');
  if (!raw) throw new Error('private_key_missing');
  try {
    if (raw.includes('-----BEGIN ')) return crypto.createPrivateKey(raw);
    const bytes = /^[0-9a-f]{64}$/i.test(raw) ? Buffer.from(raw, 'hex') : Buffer.from(raw, 'base64');
    // Ed25519 seed is wrapped in the standard PKCS#8 prefix.
    const der = bytes.length === 32 ? Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), bytes]) : bytes;
    return crypto.createPrivateKey({ key: der, format: 'der', type: 'pkcs8' });
  } catch { throw new Error('private_key_invalid'); }
}

function publicKey(value: string): crypto.KeyObject {
  const raw = value.trim().replace(/\\n/g, '\n');
  if (!raw) throw new Error('public_key_missing');
  try {
    if (raw.includes('-----BEGIN ')) return crypto.createPublicKey(raw);
    const bytes = /^[0-9a-f]{64}$/i.test(raw) ? Buffer.from(raw, 'hex') : Buffer.from(raw, 'base64');
    const der = bytes.length === 32 ? Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), bytes]) : bytes;
    return crypto.createPublicKey({ key: der, format: 'der', type: 'spki' });
  } catch { throw new Error('public_key_invalid'); }
}

/** Подписываем результат проверки, не меняя ключи лицензий пользователей. */
export function signLicenseResponse(
  value: { until: string | null; name: string; plan: string | null; features: string[]; minVersion: string | null; latestVersion: string | null },
  licenseKey: string,
  nonce: string,
  privateKeyValue = process.env.FRACS_LICENSE_PRIVATE_KEY || '',
): { payload: string; sig: string } {
  // Existing unknown secrets are never used unless their Ed25519 public key matches explicitly configured public key.
  const useLegacy = !privateKeyValue && !!process.env.LICENSE_SIGNING_KEY;
  const key = privateKey(useLegacy ? process.env.LICENSE_SIGNING_KEY! : privateKeyValue);
  if (key.asymmetricKeyType !== 'ed25519') throw new Error('private_key_not_ed25519');
  if (useLegacy) {
    const expected = publicKey(process.env.FRACS_LICENSE_PUBKEY || '');
    if (expected.asymmetricKeyType !== 'ed25519') throw new Error('public_key_not_ed25519');
    const a = crypto.createPublicKey(key).export({ format: 'der', type: 'spki' });
    const b = expected.export({ format: 'der', type: 'spki' });
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) throw new Error('key_pair_mismatch');
  }
  const payload = Buffer.from(JSON.stringify({
    ok: true, ...value,
    keyHash: crypto.createHash('sha256').update(licenseKey, 'utf8').digest('hex'),
    nonce,
    issuedAt: Date.now() / 1000,
  }), 'utf8').toString('base64url');
  const sig = crypto.sign(null, Buffer.from(payload, 'ascii'), key).toString('base64url');
  return { payload, sig };
}
