export const SAFE_TOKEN_ALPHABET: string;
export const TOKEN_REGEX: RegExp;
export function generateClientToken(length?: number): string;
export function isValidClientToken(token: string): boolean;
export function resolveOfflineTokenCollision(
  requestedToken: string,
  existingTokens: Set<string>
): { finalToken: string; collided: boolean };
