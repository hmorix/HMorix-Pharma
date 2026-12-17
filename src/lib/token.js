// Safe 6-character token generator excluding look-alike characters (0, O, 1, I)
export const SAFE_TOKEN_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const TOKEN_REGEX = /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{1,6}$/;

export function generateClientToken(length = 6) {
  if (length < 1 || length > 6) {
    throw new Error('Token length must be between 1 and 6 characters');
  }
  const bytes = new Uint8Array(length);
  if (typeof globalThis.crypto !== 'undefined' && globalThis.crypto.getRandomValues) {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < length; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  let token = '';
  for (let i = 0; i < length; i++) {
    token += SAFE_TOKEN_ALPHABET[bytes[i] % SAFE_TOKEN_ALPHABET.length];
  }
  return token;
}

export function isValidClientToken(token) {
  return TOKEN_REGEX.test(token.toUpperCase());
}

export function resolveOfflineTokenCollision(requestedToken, existingTokens) {
  const normalized = requestedToken.toUpperCase();
  if (isValidClientToken(normalized) && !existingTokens.has(normalized)) {
    return { finalToken: normalized, collided: false };
  }
  let candidate = generateClientToken(6);
  let guard = 0;
  while (existingTokens.has(candidate) && guard < 1000) {
    candidate = generateClientToken(6);
    guard++;
  }
  return { finalToken: candidate, collided: true };
}
