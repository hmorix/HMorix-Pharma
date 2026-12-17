import test from 'node:test';
import assert from 'node:assert/strict';
import {
  generateClientToken,
  isValidClientToken,
  resolveOfflineTokenCollision,
  SAFE_TOKEN_ALPHABET
} from '../src/lib/token.js';

test('generateClientToken produces 6 unambiguous uppercase alphanumeric characters', () => {
  for (let i = 0; i < 200; i++) {
    const token = generateClientToken(6);
    assert.equal(token.length, 6);
    assert.ok(isValidClientToken(token), `Invalid token generated: ${token}`);
    assert.ok(!/[0O1I]/.test(token), `Look-alike char found in ${token}`);
    for (const ch of token) {
      assert.ok(SAFE_TOKEN_ALPHABET.includes(ch));
    }
  }
});

test('isValidClientToken rejects look-alike chars and >6 char tokens', () => {
  assert.equal(isValidClientToken('AB23CD'), true);
  assert.equal(isValidClientToken('AB03CD'), false);
  assert.equal(isValidClientToken('ABO3CD'), false);
  assert.equal(isValidClientToken('AB13CD'), false);
  assert.equal(isValidClientToken('ABI3CD'), false);
  assert.equal(isValidClientToken('ABCDEFG'), false);
});

test('resolveOfflineTokenCollision reassigns colliding token to a fresh valid one', () => {
  const existing = new Set(['AB23CD', 'XY78PQ']);
  const noConflict = resolveOfflineTokenCollision('MN45RS', existing);
  assert.equal(noConflict.collided, false);
  assert.equal(noConflict.finalToken, 'MN45RS');

  const conflict = resolveOfflineTokenCollision('AB23CD', existing);
  assert.equal(conflict.collided, true);
  assert.notEqual(conflict.finalToken, 'AB23CD');
  assert.equal(existing.has(conflict.finalToken), false);
  assert.ok(isValidClientToken(conflict.finalToken));
});
