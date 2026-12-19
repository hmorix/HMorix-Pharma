import { db } from './db';
import { supabase } from './supabase';
import { computeRetryDelayMs, isDueForRetry, sortSyncQueue } from './syncQueueLogic';
import type { LocalClientRecord, LocalFileBlob } from '../types';

export interface SyncRunSummary {
  clientsSynced: number;
  filesSynced: number;
  failed: number;
  tokenReassignments: Array<{ oldToken: string; newToken: string; shopName: string }>;
}

export interface SyncTransport {
  uploadFile: (file: LocalFileBlob) => Promise<{ storagePath: string }>;
  upsertClient: (
    client: LocalClientRecord
  ) => Promise<{ final_token: string; token_reassigned: boolean }>;
  insertDocumentMeta: (file: LocalFileBlob, storagePath: string, userId: string) => Promise<void>;
  insertEditHistory: (
    item: {
      id: string;
      client_id: string;
      edited_by: string;
      edited_by_name: string;
      change_summary: string;
      diff_json: Record<string, unknown>;
      edited_at: string;
    }
  ) => Promise<void>;
}

export const defaultSupabaseTransport: SyncTransport = {
  async uploadFile(file) {
    if (!supabase) throw new Error('Supabase not configured');
    const ext = file.mime_type === 'application/pdf' ? 'pdf' : file.mime_type === 'text/csv' ? 'csv' : 'jpg';
    const path = `${file.client_id}/${file.doc_type}_${file.id}.${ext}`;
    const { error } = await supabase.storage
      .from('pharma-docs')
      .upload(path, file.blob, {
        contentType: file.mime_type,
        upsert: true
      });
    if (error) throw new Error(error.message);
    return { storagePath: path };
  },

  async upsertClient(client) {
    if (!supabase) throw new Error('Supabase not configured');
    const { data, error } = await supabase.rpc('upsert_client_with_sync', {
      p_payload: {
        id: client.id,
        token: client.token,
        shop_name: client.shop_name,
        owner_name: client.owner_name,
        licence_holder_name: client.licence_holder_name,
        phone: client.phone,
        email: client.email || null,
        address: client.address,
        country: client.country || 'India',
        state: client.state || 'Uttar Pradesh',
        district: client.district,
        lat: client.lat,
        lng: client.lng,
        gps_accuracy: client.gps_accuracy,
        captured_at: client.captured_at,
        form20_number: client.form20_number,
        form20_valid_until: client.form20_valid_until,
        form21_number: client.form21_number,
        form21_valid_until: client.form21_valid_until,
        form20b_number: client.form20b_number,
        form20b_valid_until: client.form20b_valid_until,
        form21b_number: client.form21b_number,
        form21b_valid_until: client.form21b_valid_until,
        fsda_checklist_answers: client.fsda_checklist_answers,
        pharmacist_name: client.pharmacist_name,
        pharmacist_reg_number: client.pharmacist_reg_number,
        pharmacist_valid_until: client.pharmacist_valid_until,
        stock_summary: client.stock_summary,
        stock_last_updated: client.stock_last_updated,
        stock_items_count: client.stock_items_count,
        stock_csv_preview: client.stock_csv_preview,
        agreement_pdf_sha256: client.agreement_pdf_sha256,
        shop_photo_lat: client.shop_photo_lat,
        shop_photo_lng: client.shop_photo_lng,
        shop_photo_distance_m: client.shop_photo_distance_m,
        dpdp_consent_accepted: client.dpdp_consent_accepted,
        dpdp_consent_at: client.dpdp_consent_at,
        updated_at: client.updated_at
      }
    });
    if (error) throw new Error(error.message);
    return data as { final_token: string; token_reassigned: boolean };
  },

  async insertDocumentMeta(file, storagePath, userId) {
    if (!supabase) throw new Error('Supabase not configured');
    const { error } = await supabase.from('client_documents').upsert({
      id: file.id,
      client_id: file.client_id,
      doc_type: file.doc_type,
      storage_path: storagePath,
      mime_type: file.mime_type,
      file_size_bytes: file.file_size_bytes,
      sha256_hash: file.sha256_hash || null,
      captured_at: file.captured_at,
      uploaded_by: userId
    });
    if (error) throw new Error(error.message);
  },

  async insertEditHistory(item) {
    if (!supabase) throw new Error('Supabase not configured');
    const { error } = await supabase.from('client_edit_history').upsert({
      id: item.id,
      client_id: item.client_id,
      edited_by: item.edited_by,
      edited_by_name: item.edited_by_name,
      change_summary: item.change_summary,
      diff_json: item.diff_json,
      edited_at: item.edited_at
    });
    if (error) throw new Error(error.message);
  }
};

export async function enqueueClientForSync(clientId: string): Promise<void> {
  const existing = await db.syncQueue
    .where('entity_id')
    .equals(clientId)
    .and((item) => item.entity_type === 'client')
    .first();
  if (!existing) {
    await db.syncQueue.add({
      entity_type: 'client',
      entity_id: clientId,
      client_id: clientId,
      attempts: 0,
      next_retry_at: new Date().toISOString(),
      created_at: new Date().toISOString()
    });
  }
}

export async function enqueueFileForSync(fileId: string, clientId: string): Promise<void> {
  const existing = await db.syncQueue
    .where('entity_id')
    .equals(fileId)
    .and((item) => item.entity_type === 'file')
    .first();
  if (!existing) {
    await db.syncQueue.add({
      entity_type: 'file',
      entity_id: fileId,
      client_id: clientId,
      attempts: 0,
      next_retry_at: new Date().toISOString(),
      created_at: new Date().toISOString()
    });
  }
}

export async function enqueueEditHistoryForSync(historyId: string, clientId: string): Promise<void> {
  await db.syncQueue.add({
    entity_type: 'edit_history',
    entity_id: historyId,
    client_id: clientId,
    attempts: 0,
    next_retry_at: new Date().toISOString(),
    created_at: new Date().toISOString()
  });
}

export interface ProcessSyncOptions {
  forceRetry?: boolean;
  transport?: SyncTransport;
}

export async function retrySingleFile(
  fileId: string,
  currentUserId: string,
  transport: SyncTransport = defaultSupabaseTransport
): Promise<void> {
  const file = await db.files.get(fileId);
  if (!file) throw new Error('File not found in local IndexedDB');
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    throw new Error('Device is offline');
  }
  const client = await db.clients.get(file.client_id);
  if (client && client.sync_status !== 'synced') {
    const res = await transport.upsertClient(client);
    await db.clients.update(client.id, {
      original_offline_token: res.token_reassigned ? client.token : client.original_offline_token,
      token: res.final_token || client.token,
      sync_status: 'synced',
      sync_error: undefined
    });
  }
  const { storagePath } = await transport.uploadFile(file);
  await transport.insertDocumentMeta(file, storagePath, currentUserId);
  await db.files.update(file.id, {
    storage_path: storagePath,
    sync_status: 'synced',
    sync_error: undefined
  });
  const qItem = await db.syncQueue
    .where('entity_id')
    .equals(fileId)
    .and((q) => q.entity_type === 'file')
    .first();
  if (qItem?.id !== undefined) {
    await db.syncQueue.delete(qItem.id);
  }
}

export async function processSyncQueue(
  currentUserId: string,
  options: ProcessSyncOptions | SyncTransport = {}
): Promise<SyncRunSummary> {
  const transport =
    'uploadFile' in options ? options : options.transport || defaultSupabaseTransport;
  const forceRetry = 'uploadFile' in options ? false : Boolean(options.forceRetry);

  const summary: SyncRunSummary = {
    clientsSynced: 0,
    filesSynced: 0,
    failed: 0,
    tokenReassignments: []
  };

  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return summary;
  }

  // Ensure Supabase session token is fresh before syncing queue
  if (supabase && transport === defaultSupabaseTransport) {
    const { data } = await supabase.auth.getSession();
    if (!data.session) {
      await supabase.auth.refreshSession().catch(() => {});
    }
  }

  const queueItems = sortSyncQueue(await db.syncQueue.toArray());
  const now = Date.now();

  for (const item of queueItems) {
    if (!forceRetry && !isDueForRetry(item.next_retry_at, now)) continue;

    try {
      if (item.entity_type === 'client') {
        const client = await db.clients.get(item.entity_id);
        if (!client) {
          if (item.id !== undefined) await db.syncQueue.delete(item.id);
          continue;
        }
        const res = await transport.upsertClient(client);
        const finalToken = res.final_token || client.token;
        if (res.token_reassigned && finalToken !== client.token) {
          summary.tokenReassignments.push({
            oldToken: client.token,
            newToken: finalToken,
            shopName: client.shop_name
          });
        }
        await db.clients.update(client.id, {
          original_offline_token: res.token_reassigned ? client.token : client.original_offline_token,
          token: finalToken,
          sync_status: 'synced',
          sync_error: undefined
        });
        if (item.id !== undefined) await db.syncQueue.delete(item.id);
        summary.clientsSynced++;
      } else if (item.entity_type === 'file') {
        const file = await db.files.get(item.entity_id);
        if (!file) {
          if (item.id !== undefined) await db.syncQueue.delete(item.id);
          continue;
        }
        const { storagePath } = await transport.uploadFile(file);
        await transport.insertDocumentMeta(file, storagePath, currentUserId);
        // Never delete local data until server confirms above!
        await db.files.update(file.id, {
          storage_path: storagePath,
          sync_status: 'synced',
          sync_error: undefined
        });
        if (item.id !== undefined) await db.syncQueue.delete(item.id);
        summary.filesSynced++;
      } else if (item.entity_type === 'edit_history') {
        const hist = await db.editHistory.get(item.entity_id);
        if (!hist) {
          if (item.id !== undefined) await db.syncQueue.delete(item.id);
          continue;
        }
        await transport.insertEditHistory(hist);
        await db.editHistory.update(hist.id, { sync_status: 'synced' });
        if (item.id !== undefined) await db.syncQueue.delete(item.id);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Sync failed';
      const nextRetry = new Date(Date.now() + computeRetryDelayMs(item.attempts + 1)).toISOString();
      if (item.id !== undefined) {
        await db.syncQueue.update(item.id, {
          attempts: item.attempts + 1,
          last_error: msg,
          next_retry_at: nextRetry
        });
      }
      if (item.entity_type === 'client') {
        await db.clients.update(item.entity_id, { sync_status: 'failed', sync_error: msg });
      } else if (item.entity_type === 'file') {
        await db.files.update(item.entity_id, { sync_status: 'failed', sync_error: msg });
      }
      summary.failed++;
    }
  }

  return summary;
}
