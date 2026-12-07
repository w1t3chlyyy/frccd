import crypto from 'node:crypto';

/** Подписываем результат проверки, не меняя ключи лицензий пользователей. */
export function signLicenseResponse(
  value: { until: string | null; name: string; plan: string | null; features: string[]; minVersion: string | null; latestVersion: string | null },
  licenseKey: string,
  nonce: string,
  privateKeyValue = process.env.FRACS_LICENSE_PRIVATE_KEY || '',
): { payload: string; sig: string } {
  const raw = privateKeyValue.trim().replace(/\\n/g, '\n');
  if (!raw) throw new Error('license signer not configured');
  let key: crypto.KeyObject;
  try {
    key = raw.includes('-----BEGIN ')
      ? crypto.createPrivateKey(raw)
      : crypto.createPrivateKey({ key: Buffer.from(raw, 'base64'), format: 'der', type: 'pkcs8' });
  } catch { throw new Error('license signer misconfigured'); }
  if (key.asymmetricKeyType !== 'ed25519') throw new Error('license signer must use Ed25519');
  const payload = Buffer.from(JSON.stringify({
    ok: true, ...value,
    keyHash: crypto.createHash('sha256').update(licenseKey, 'utf8').digest('hex'),
    nonce,
    issuedAt: Date.now() / 1000,
  }), 'utf8').toString('base64url');
  const sig = crypto.sign(null, Buffer.from(payload, 'ascii'), key).toString('base64url');
  return { payload, sig };
}
