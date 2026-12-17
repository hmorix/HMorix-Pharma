export interface QueueOrderable {
  id?: number;
  entity_type: 'client' | 'file' | 'edit_history';
  entity_id: string;
  client_id: string;
  attempts: number;
  next_retry_at: string;
}

export function sortSyncQueue<T extends QueueOrderable>(items: T[]): T[];
export function isDueForRetry(nextRetryAtIso: string, nowMs?: number): boolean;
export function computeRetryDelayMs(attempts: number): number;
