import Dexie, { type Table } from 'dexie';
import type {
  FsdaChecklistItem,
  LocalClientRecord,
  LocalEditHistoryItem,
  LocalFileBlob,
  SyncQueueItem
} from '../types';

export interface AppSettingRow {
  key: string;
  value: string;
}

export interface BiometricVaultRow {
  id: string; // 'active_biometric'
  user_id: string;
  email_or_label: string;
  role: string;
  credential_id: string;
  encrypted_refresh_token: string;
  iv_base64: string;
  aes_key_jwk: JsonWebKey;
  updated_at: string;
}

export interface WizardDraftRow {
  id: string; // 'current_draft'
  step: number;
  payload: Record<string, unknown>;
  updated_at: string;
}

class HMorixPharmaDB extends Dexie {
  clients!: Table<LocalClientRecord, string>;
  files!: Table<LocalFileBlob, string>;
  syncQueue!: Table<SyncQueueItem, number>;
  editHistory!: Table<LocalEditHistoryItem, string>;
  fsdaChecklist!: Table<FsdaChecklistItem, string>;
  settings!: Table<AppSettingRow, string>;
  biometricVault!: Table<BiometricVaultRow, string>;
  wizardDraft!: Table<WizardDraftRow, string>;

  constructor() {
    super('hmorix_pharma_offline_db');
    this.version(1).stores({
      clients: 'id, token, phone, shop_name, captured_at, sync_status, updated_at',
      files: 'id, client_id, doc_type, sync_status',
      syncQueue: '++id, entity_type, entity_id, client_id, next_retry_at',
      editHistory: 'id, client_id, edited_at, sync_status',
      fsdaChecklist: 'id, code, sort_order, is_active',
      settings: 'key',
      biometricVault: 'id, user_id',
      wizardDraft: 'id'
    });
  }
}

export const db = new HMorixPharmaDB();

export async function requestPersistentStorage(): Promise<boolean> {
  if (typeof navigator === 'undefined' || !navigator.storage?.persist) {
    return false;
  }
  try {
    const already = await navigator.storage.persisted();
    if (already) return true;
    return await navigator.storage.persist();
  } catch {
    return false;
  }
}

export const DEFAULT_FSDA_CHECKLIST: FsdaChecklistItem[] = [
  {
    id: 'local-1',
    code: 'FSDA_FORM20_21',
    title_en: 'Valid Form 20 & Form 21 Retail Drug Licence displayed prominently',
    title_hi: 'वैध फॉर्म 20 और फॉर्म 21 खुदरा दवा लाइसेंस स्पष्ट रूप से प्रदर्शित',
    category: 'licence',
    is_mandatory: true,
    is_active: true,
    sort_order: 1,
    notice_reference: 'UP FSDA Rule 62'
  },
  {
    id: 'local-2',
    code: 'FSDA_FORM20B_21B',
    title_en: 'Form 20B / 21B verified if wholesale billing is active',
    title_hi: 'यदि थोक बिक्री है तो फॉर्म 20B / 21B सत्यापित',
    category: 'licence',
    is_mandatory: false,
    is_active: true,
    sort_order: 2,
    notice_reference: 'UP FSDA Wholesale Rule 61(2)'
  },
  {
    id: 'local-3',
    code: 'FSDA_PHARMACIST_PRESENCE',
    title_en: 'Registered Pharmacist active on UP Pharmacy Council & present',
    title_hi: 'पंजीकृत फार्मासिस्ट यूपी फार्मेसी काउंसिल में सक्रिय और उपस्थित',
    category: 'pharmacist',
    is_mandatory: true,
    is_active: true,
    sort_order: 3,
    notice_reference: 'Section 42 Pharmacy Act'
  },
  {
    id: 'local-4',
    code: 'FSDA_WEBSITE_FOOTER',
    title_en: 'Website displays Drug Licence No., Pharmacist Name & Store Address',
    title_hi: 'वेबसाइट फुटर में ड्रग लाइसेंस नंबर, फार्मासिस्ट नाम और दुकान का पता',
    category: 'website',
    is_mandatory: true,
    is_active: true,
    sort_order: 4,
    notice_reference: 'UP FSDA E-Info Circular'
  },
  {
    id: 'local-5',
    code: 'DPDP_CONSENT_NOTICE',
    title_en: 'DPDP Act 2023 Consent obtained without Aadhaar',
    title_hi: 'बिना आधार के DPDP अधिनियम 2023 सहमति प्राप्त',
    category: 'dpdp',
    is_mandatory: true,
    is_active: true,
    sort_order: 5,
    notice_reference: 'DPDP Act 2023'
  }
];
