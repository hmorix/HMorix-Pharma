import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeRetryDelayMs,
  isDueForRetry,
  sortSyncQueue
} from '../src/lib/syncQueueLogic.js';

test('sortSyncQueue ensures parent client syncs before files and edit history', () => {
  const items = [
    { id: 1, entity_type: 'edit_history', entity_id: 'h1', client_id: 'c1', attempts: 0, next_retry_at: '2026-01-01T00:00:00Z' },
    { id: 2, entity_type: 'file', entity_id: 'f1', client_id: 'c1', attempts: 0, next_retry_at: '2026-01-01T00:00:00Z' },
    { id: 3, entity_type: 'client', entity_id: 'c1', client_id: 'c1', attempts: 0, next_retry_at: '2026-01-01T00:00:00Z' }
  ];

  const sorted = sortSyncQueue(items);
  assert.deepEqual(
    sorted.map((x) => x.entity_type),
    ['client', 'file', 'edit_history']
  );
});

test('computeRetryDelayMs backs off exponentially and caps at 5 minutes', () => {
  assert.equal(computeRetryDelayMs(0), 2000);
  assert.equal(computeRetryDelayMs(1), 4000);
  assert.equal(computeRetryDelayMs(3), 16000);
  assert.equal(computeRetryDelayMs(10), 300000);
});

test('isDueForRetry respects next_retry_at timestamp', () => {
  const now = Date.parse('2026-12-17T10:00:00Z');
  assert.equal(isDueForRetry('2026-12-17T09:59:59Z', now), true);
  assert.equal(isDueForRetry('2026-12-17T10:00:00Z', now), true);
  assert.equal(isDueForRetry('2026-12-17T10:05:00Z', now), false);
});
