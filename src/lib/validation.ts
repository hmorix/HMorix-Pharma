import { z } from 'zod';
import type { StockCsvRow } from '../types';

export const ALLOWED_UPLOAD_MIME_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/pdf',
  'text/csv'
] as const;

export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024; // 5 MB hard cap (images compressed to ~300 KB)

const AADHAAR_KEYWORD_OR_PATTERN = /\b(aadhaar|aadhar|uidai)\b/i;
const SECRET_PATTERN = /(password|passwd|secret|api[_-]?key|sk_live|ghp_|token=)/i;

export function assertNoAadhaar(text: string): boolean {
  return !AADHAAR_KEYWORD_OR_PATTERN.test(text);
}

export const shopStepSchema = z.object({
  shop_name: z.string().trim().min(2, 'Shop name is required').max(140),
  owner_name: z.string().trim().min(2, 'Owner name is required').max(120),
  licence_holder_name: z.string().trim().min(2, 'Licence holder name is required').max(120),
  phone: z
    .string()
    .trim()
    .regex(/^[6-9]\d{9}$/, 'Enter valid 10-digit Indian mobile number'),
  email: z.string().trim().email('Invalid email').optional().or(z.literal('')),
  address: z
    .string()
    .trim()
    .min(5, 'Full shop address is required')
    .max(400)
    .refine(assertNoAadhaar, 'DPDP compliance: do not include Aadhaar references'),
  country: z.string().trim().min(2).max(80),
  state: z.string().trim().min(2).max(80),
  district: z.string().trim().min(2).max(80),
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180)
});

export const licenceStepSchema = z.object({
  form20_number: z.string().trim().min(3, 'Form 20 licence number required').max(80),
  form20_valid_until: z.string().min(4, 'Form 20 validity date required'),
  form21_number: z.string().trim().min(3, 'Form 21 licence number required').max(80),
  form21_valid_until: z.string().min(4, 'Form 21 validity date required'),
  form20b_number: z.string().trim().max(80).optional().or(z.literal('')),
  form20b_valid_until: z.string().optional().or(z.literal('')),
  form21b_number: z.string().trim().max(80).optional().or(z.literal('')),
  form21b_valid_until: z.string().optional().or(z.literal(''))
});

export const pharmacistStepSchema = z.object({
  pharmacist_name: z.string().trim().min(2, 'Pharmacist name required').max(120),
  pharmacist_reg_number: z.string().trim().min(3, 'Pharmacy Council registration number required').max(80),
  pharmacist_valid_until: z.string().min(4, 'Registration validity date required')
});

export const linkedAccountSchema = z.object({
  account_type: z.enum(['email', 'phone', 'domain', 'github', 'hosting', 'analytics', 'other']),
  identifier: z
    .string()
    .trim()
    .min(2)
    .max(160)
    .refine((v) => !SECRET_PATTERN.test(v), 'Never store passwords, API keys, or secrets!'),
  linked_to: z
    .string()
    .trim()
    .min(2)
    .max(160)
    .refine((v) => !SECRET_PATTERN.test(v), 'Never store passwords or secrets!'),
  notes: z
    .string()
    .trim()
    .max(300)
    .optional()
    .or(z.literal(''))
    .refine((v) => !v || !SECRET_PATTERN.test(v), 'Never store passwords or secrets in notes!'),
  recorded_date: z.string().min(4)
});

export const supportTicketSchema = z.object({
  title: z.string().trim().min(3, 'Title too short').max(120),
  description: z
    .string()
    .trim()
    .min(5, 'Describe the issue')
    .max(1500)
    .refine(assertNoAadhaar, 'Do not share Aadhaar details in support tickets'),
  priority: z.enum(['low', 'medium', 'high', 'urgent'])
});

export function parseStockCsv(csvText: string): { rows: StockCsvRow[]; errors: string[] } {
  const lines = csvText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length === 0) {
    return { rows: [], errors: ['Empty CSV file'] };
  }
  const rows: StockCsvRow[] = [];
  const errors: string[] = [];
  const startIdx = lines[0].toLowerCase().includes('name') ? 1 : 0;

  for (let i = startIdx; i < lines.length; i++) {
    const cols = lines[i].split(',').map((c) => c.trim());
    if (cols.length < 4) {
      errors.push(`Row ${i + 1}: expected 4 columns (name,batch,expiry,qty)`);
      continue;
    }
    const qty = Number(cols[3]);
    if (!cols[0] || !cols[1] || !cols[2] || Number.isNaN(qty) || qty < 0) {
      errors.push(`Row ${i + 1}: invalid values`);
      continue;
    }
    rows.push({
      name: cols[0].slice(0, 100),
      batch: cols[1].slice(0, 50),
      expiry: cols[2].slice(0, 20),
      qty
    });
  }
  return { rows, errors };
}

export function validateUploadFile(file: { type: string; size: number }): string | null {
  if (!ALLOWED_UPLOAD_MIME_TYPES.includes(file.type as (typeof ALLOWED_UPLOAD_MIME_TYPES)[number])) {
    return `Unsupported file type: ${file.type || 'unknown'}`;
  }
  if (file.size > MAX_UPLOAD_BYTES) {
    return `File exceeds 5 MB limit (${Math.round(file.size / 1024)} KB)`;
  }
  return null;
}
