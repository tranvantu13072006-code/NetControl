import { createHash, createPublicKey, sign, verify } from 'node:crypto';

export const fingerprint = value => createHash('sha256').update(value).digest('hex');
export const encodePublicKey = key => key.export({ type: 'spki', format: 'der' }).toString('base64url');
export const deviceIdentity = encoded => fingerprint(Buffer.from(encoded, 'base64url'));
export const isDeviceId = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
export const isChallenge = value => typeof value === 'string' && /^[A-Za-z0-9_-]{43}$/.test(value);

function message(action, body) {
  return Buffer.from(JSON.stringify(['netcontrol-agent/v1', action, body]));
}

export function signedAgentBody(key, action, body) {
  return { body, signature: sign(null, message(action, body), key).toString('base64url') };
}

export function validAgentProof(encoded, action, body, signature) {
  if (typeof encoded !== 'string' || !/^[A-Za-z0-9_-]{59}$/.test(encoded) ||
      typeof signature !== 'string' || !/^[A-Za-z0-9_-]{86}$/.test(signature)) return false;
  try {
    const key = createPublicKey({ key: Buffer.from(encoded, 'base64url'), type: 'spki', format: 'der' });
    return key.asymmetricKeyType === 'ed25519' && encodePublicKey(key) === encoded &&
      verify(null, message(action, body), key, Buffer.from(signature, 'base64url'));
  } catch {
    return false;
  }
}
