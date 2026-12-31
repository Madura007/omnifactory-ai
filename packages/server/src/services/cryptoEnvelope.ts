import crypto from 'node:crypto';

const ENVELOPE_PREFIX = 'enc:v1:';

function deriveAesKey(keyMaterial: string): Buffer {
  return crypto.createHash('sha256').update(keyMaterial, 'utf8').digest();
}

export function sha256Hex(input: string): string {
  return crypto.createHash('sha256').update(input, 'utf8').digest('hex');
}

export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalJson(item)).join(',')}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) =>
    a.localeCompare(b),
  );
  return `{${entries
    .map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`)
    .join(',')}}`;
}

export function hashPayload(obj: unknown): string {
  return sha256Hex(canonicalJson(obj));
}

export function encryptSecret(plaintext: string, keyMaterial: string): string {
  if (!keyMaterial) {
    throw new Error('CRYPTO_ERROR: Missing encryption key material.');
  }
  const key = deriveAesKey(keyMaterial);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${ENVELOPE_PREFIX}${iv.toString('base64')}:${tag.toString('base64')}:${ciphertext.toString('base64')}`;
}

export function isEncryptedEnvelope(value: string): boolean {
  return value.startsWith(ENVELOPE_PREFIX);
}

export function decryptSecret(envelope: string, keyMaterial: string): string {
  if (!isEncryptedEnvelope(envelope)) {
    throw new Error('CRYPTO_ERROR: Invalid envelope format.');
  }
  if (!keyMaterial) {
    throw new Error('CRYPTO_ERROR: Missing decryption key material.');
  }
  const parts = envelope.slice(ENVELOPE_PREFIX.length).split(':');
  if (parts.length !== 3) {
    throw new Error('CRYPTO_ERROR: Corrupted envelope parts.');
  }
  const [ivB64, tagB64, dataB64] = parts;
  const key = deriveAesKey(keyMaterial);
  const iv = Buffer.from(ivB64, 'base64');
  const tag = Buffer.from(tagB64, 'base64');
  const ciphertext = Buffer.from(dataB64, 'base64');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  return plaintext.toString('utf8');
}
