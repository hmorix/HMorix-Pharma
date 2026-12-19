export type UserRole = 'super_admin' | 'field_agent' | 'developer' | 'client';

export type SyncStatus = 'synced' | 'pending' | 'failed';

export type PipelineStage =
  | 'Registered'
  | 'Website built'
  | 'Domain configured'
  | 'FSDA + DPDP audit'
  | 'Documents verified'
  | 'Live';

export const PIPELINE_STAGES: PipelineStage[] = [
  'Registered',
  'Website built',
  'Domain configured',
  'FSDA + DPDP audit',
  'Documents verified',
  'Live'
];

export type DocType =
  | 'form20'
  | 'form21'
  | 'form20b'
  | 'form21b'
  | 'pharmacist_cert'
  | 'pharmacist_photo'
  | 'signature'
  | 'agent_client_selfie'
  | 'shop_photo'
  | 'agreement_pdf'
  | 'stock_csv'
  | 'ticket_photo';

export interface Profile {
  id: string;
  role: UserRole;
  full_name: string;
  phone?: string | null;
  email?: string | null;
  agent_code?: string | null;
  biometric_enabled: boolean;
}

export interface FsdaChecklistItem {
  id: string;
  code: string;
  title_en: string;
  title_hi: string;
  category: 'licence' | 'pharmacist' | 'dpdp' | 'website' | 'stock';
  is_mandatory: boolean;
  is_active: boolean;
  sort_order: number;
  notice_reference?: string | null;
}

export interface StockCsvRow {
  name: string;
  batch: string;
  expiry: string;
  qty: number;
}

export interface LocalClientRecord {
  id: string;
  token: string;
  original_offline_token?: string | null;
  client_user_id?: string | null;
  agent_id: string;
  shop_name: string;
  owner_name: string;
  licence_holder_name: string;
  phone: string;
  email?: string;
  address: string;
  country?: string;
  state?: string;
  district: string;
  lat: number;
  lng: number;
  gps_accuracy?: number;
  captured_at: string;
  form20_number?: string;
  form20_valid_until?: string;
  form21_number?: string;
  form21_valid_until?: string;
  form20b_number?: string;
  form20b_valid_until?: string;
  form21b_number?: string;
  form21b_valid_until?: string;
  fsda_checklist_answers: Record<string, boolean>;
  pharmacist_name: string;
  pharmacist_reg_number: string;
  pharmacist_valid_until?: string;
  stock_summary?: string;
  stock_last_updated?: string;
  stock_items_count: number;
  stock_csv_preview: StockCsvRow[];
  agreement_pdf_sha256?: string;
  shop_photo_lat?: number;
  shop_photo_lng?: number;
  shop_photo_distance_m?: number;
  dpdp_consent_accepted: boolean;
  dpdp_consent_at?: string;
  pipeline_stage: PipelineStage;
  audit_checklist_state: Record<string, boolean>;
  updated_at: string;
  created_at: string;
  sync_status: SyncStatus;
  sync_error?: string;
}

export interface LocalFileBlob {
  id: string;
  client_id: string;
  doc_type: DocType;
  file_name: string;
  mime_type: string;
  file_size_bytes: number;
  blob: Blob;
  sha256_hash?: string;
  captured_at: string;
  storage_path?: string;
  sync_status: SyncStatus;
  sync_error?: string;
}

export interface SyncQueueItem {
  id?: number;
  entity_type: 'client' | 'file' | 'edit_history';
  entity_id: string;
  client_id: string;
  attempts: number;
  last_error?: string;
  next_retry_at: string;
  created_at: string;
}

export interface LocalEditHistoryItem {
  id: string;
  client_id: string;
  edited_by: string;
  edited_by_name: string;
  change_summary: string;
  diff_json: Record<string, unknown>;
  edited_at: string;
  sync_status: SyncStatus;
}

export interface SupportTicket {
  id: string;
  client_id: string;
  created_by: string;
  assigned_to?: string | null;
  title: string;
  description: string;
  priority: 'low' | 'medium' | 'high' | 'urgent';
  status: 'Open' | 'In progress' | 'Resolved';
  photo_path?: string | null;
  created_at: string;
  updated_at: string;
}

export interface LinkedAccountRecord {
  id: string;
  client_id: string;
  account_type: 'email' | 'phone' | 'domain' | 'github' | 'hosting' | 'analytics' | 'other';
  identifier: string;
  linked_to: string;
  notes?: string | null;
  recorded_date: string;
  created_by: string;
  created_at: string;
}
