import test from 'node:test';
import assert from 'node:assert/strict';
import { haversineMeters } from '../src/lib/geo.js';

test('haversineMeters detects distance > 100m accurately', () => {
  assert.equal(haversineMeters(26.8467, 80.9462, 26.8467, 80.9462), 0);
  const dist = haversineMeters(26.8467, 80.9462, 26.8487, 80.9462);
  assert.ok(dist > 200 && dist < 240, `Expected ~222m, got ${dist}`);
});
