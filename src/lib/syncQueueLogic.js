const ENTITY_PRIORITY = {
  client: 0,
  file: 1,
  edit_history: 2
};

export function sortSyncQueue(items) {
  return [...items].sort(
    (a, b) => (ENTITY_PRIORITY[a.entity_type] ?? 9) - (ENTITY_PRIORITY[b.entity_type] ?? 9)
  );
}

export function isDueForRetry(nextRetryAtIso, nowMs = Date.now()) {
  return new Date(nextRetryAtIso).getTime() <= nowMs;
}

export function computeRetryDelayMs(attempts) {
  return Math.min(300_000, 2000 * Math.pow(2, Math.min(attempts, 8)));
}
