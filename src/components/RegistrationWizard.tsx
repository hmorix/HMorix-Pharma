import { useEffect, useRef, useState } from 'react';
import SignaturePad from 'signature_pad';
import {
  AlertTriangle,
  CheckCircle2,
  FileText,
  MapPin,
  RefreshCw,
  ShieldAlert,
  Upload
} from 'lucide-react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, DEFAULT_FSDA_CHECKLIST } from '../lib/db';
import { captureCurrentPosition, haversineMeters } from '../lib/geo';
import { burnShopWatermark, compressImageBlob } from '../lib/imageCompress';
import { generateAgreementPdf } from '../lib/pdfGenerator';
import { enqueueClientForSync, enqueueFileForSync } from '../lib/syncEngine';
import { generateClientToken } from '../lib/token';
import {
  licenceStepSchema,
  parseStockCsv,
  pharmacistStepSchema,
  shopStepSchema,
  validateUploadFile
} from '../lib/validation';
import { LiveCameraCapture } from './LiveCameraCapture';
import { LeafletMap } from './LeafletMap';
import { SearchableSelect } from './SearchableSelect';
import { CITIES_BY_STATE, COUNTRIES, STATES_BY_COUNTRY } from '../data/locations';
import { t, type Lang } from '../i18n/translations';
import type {
  DocType,
  FsdaChecklistItem,
  LocalClientRecord,
  LocalFileBlob,
  Profile,
  StockCsvRow
} from '../types';

interface RegistrationWizardProps {
  lang: Lang;
  profile: Profile;
  onRegistered: (client: LocalClientRecord) => void;
}

interface WizardFormState {
  shop_name: string;
  owner_name: string;
  licence_holder_name: string;
  phone: string;
  email: string;
  address: string;
  country: string;
  state: string;
  district: string;
  lat: number;
  lng: number;
  gps_accuracy: number;
  captured_at: string;
  form20_number: string;
  form20_valid_until: string;
  form21_number: string;
  form21_valid_until: string;
  form20b_number: string;
  form20b_valid_until: string;
  form21b_number: string;
  form21b_valid_until: string;
  fsda_checklist_answers: Record<string, boolean>;
  pharmacist_name: string;
  pharmacist_reg_number: string;
  pharmacist_valid_until: string;
  stock_summary: string;
  stock_last_updated: string;
  stock_csv_preview: StockCsvRow[];
  stock_items_count: number;
  dpdp_consent_accepted: boolean;
  dpdp_consent_at: string;
}

const initialFormState = (): WizardFormState => ({
  shop_name: '',
  owner_name: '',
  licence_holder_name: '',
  phone: '',
  email: '',
  address: '',
  country: 'India',
  state: 'Uttar Pradesh',
  district: 'Lucknow',
  lat: 26.8467,
  lng: 80.9462,
  gps_accuracy: 0,
  captured_at: new Date().toISOString(),
  form20_number: '',
  form20_valid_until: '',
  form21_number: '',
  form21_valid_until: '',
  form20b_number: '',
  form20b_valid_until: '',
  form21b_number: '',
  form21b_valid_until: '',
  fsda_checklist_answers: {},
  pharmacist_name: '',
  pharmacist_reg_number: '',
  pharmacist_valid_until: '',
  stock_summary: '',
  stock_last_updated: new Date().toISOString().slice(0, 10),
  stock_csv_preview: [],
  stock_items_count: 0,
  dpdp_consent_accepted: false,
  dpdp_consent_at: ''
});

export function RegistrationWizard({
  lang,
  profile,
  onRegistered
}: RegistrationWizardProps) {
  const [step, setStep] = useState(1);
  const [form, setForm] = useState<WizardFormState>(initialFormState);
  const [draftNote, setDraftNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [gpsBusy, setGpsBusy] = useState(false);

  // In-memory Blob captures for current registration
  const [files, setFiles] = useState<Partial<Record<DocType, { blob: Blob; name: string; mime: string }>>>({});
  const [previews, setPreviews] = useState<Partial<Record<DocType, string>>>({});
  const [signatureDataUrl, setSignatureDataUrl] = useState<string | null>(null);
  const [pdfHash, setPdfHash] = useState<string | null>(null);
  const [shopPhotoMeta, setShopPhotoMeta] = useState<{
    lat: number;
    lng: number;
    distanceM: number;
  } | null>(null);
  const [completedToken, setCompletedToken] = useState<{
    token: string;
    date: string;
  } | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const sigCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const sigPadRef = useRef<SignaturePad | null>(null);

  const checklistRows =
    useLiveQuery(() => db.fsdaChecklist.orderBy('sort_order').toArray(), []) ||
    DEFAULT_FSDA_CHECKLIST;
  const activeChecklist: FsdaChecklistItem[] =
    checklistRows.length > 0 ? checklistRows.filter((i) => i.is_active) : DEFAULT_FSDA_CHECKLIST;

  // Restore saved offline draft on mount
  useEffect(() => {
    db.wizardDraft.get('current_draft').then((draft) => {
      if (draft?.payload) {
        setForm((prev) => ({ ...prev, ...(draft.payload as Partial<WizardFormState>) }));
        if (draft.step) setStep(draft.step);
      }
    });
  }, []);

  // Init signature pad when entering Step 5
  useEffect(() => {
    if (step !== 5 || !sigCanvasRef.current) return;
    const canvas = sigCanvasRef.current;
    canvas.width = canvas.offsetWidth || 320;
    canvas.height = 150;
    sigPadRef.current = new SignaturePad(canvas, {
      backgroundColor: 'rgb(255, 255, 255)',
      penColor: 'rgb(15, 23, 42)'
    });
    return () => {
      sigPadRef.current?.off();
    };
  }, [step]);

  const saveDraft = async (nextStep: number, nextForm: WizardFormState) => {
    await db.wizardDraft.put({
      id: 'current_draft',
      step: nextStep,
      payload: nextForm as unknown as Record<string, unknown>,
      updated_at: new Date().toISOString()
    });
    setDraftNote(t(lang, 'draftSaved'));
    setTimeout(() => setDraftNote(null), 2200);
  };

  const updateField = <K extends keyof WizardFormState>(key: K, value: WizardFormState[K]) => {
    setForm((prev) => ({ ...prev, [key]: value }));
  };

  const handleRefreshGps = async () => {
    setGpsBusy(true);
    setError(null);
    try {
      const coords = await captureCurrentPosition();
      setForm((prev) => ({
        ...prev,
        lat: coords.lat,
        lng: coords.lng,
        gps_accuracy: coords.accuracy,
        captured_at: coords.timestamp
      }));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to fetch GPS');
    } finally {
      setGpsBusy(false);
    }
  };

  const handleFileUpload = async (docType: DocType, file: File) => {
    setError(null);
    const validationErr = validateUploadFile(file);
    if (validationErr) {
      setError(validationErr);
      return;
    }
    let finalBlob: Blob = file;
    let finalMime = file.type;
    if (file.type.startsWith('image/')) {
      finalBlob = await compressImageBlob(file);
      finalMime = 'image/jpeg';
    }
    setFiles((prev) => ({
      ...prev,
      [docType]: { blob: finalBlob, name: file.name, mime: finalMime }
    }));
    if (finalMime.startsWith('image/')) {
      setPreviews((prev) => ({ ...prev, [docType]: URL.createObjectURL(finalBlob) }));
    }
  };

  const handleStockCsvUpload = async (file: File) => {
    setError(null);
    const text = await file.text();
    const parsed = parseStockCsv(text);
    if (parsed.rows.length === 0) {
      setError(parsed.errors[0] || 'No valid stock rows found in CSV');
      return;
    }
    setForm((prev) => ({
      ...prev,
      stock_csv_preview: parsed.rows.slice(0, 25),
      stock_items_count: parsed.rows.length
    }));
    setFiles((prev) => ({
      ...prev,
      stock_csv: {
        blob: new Blob([text], { type: 'text/csv' }),
        name: file.name,
        mime: 'text/csv'
      }
    }));
  };

  const handleGeneratePdf = async () => {
    setError(null);
    let sigUrl = signatureDataUrl;
    if (sigPadRef.current && !sigPadRef.current.isEmpty()) {
      sigUrl = sigPadRef.current.toDataURL('image/png');
      setSignatureDataUrl(sigUrl);
      const sigBlob = await fetch(sigUrl).then((r) => r.blob());
      setFiles((prev) => ({
        ...prev,
        signature: { blob: sigBlob, name: 'signature.png', mime: 'image/png' }
      }));
    }
    const previewToken = 'DRAFT1';
    const { pdfBlob, sha256 } = await generateAgreementPdf({
      token: previewToken,
      shopName: form.shop_name || 'Medical Store',
      ownerName: form.owner_name,
      licenceHolderName: form.licence_holder_name,
      phone: form.phone,
      email: form.email,
      address: form.address,
      district: form.district,
      lat: form.lat,
      lng: form.lng,
      capturedAt: form.captured_at,
      form20Number: form.form20_number,
      form20Valid: form.form20_valid_until,
      form21Number: form.form21_number,
      form21Valid: form.form21_valid_until,
      form20bNumber: form.form20b_number,
      form21bNumber: form.form21b_number,
      pharmacistName: form.pharmacist_name,
      pharmacistReg: form.pharmacist_reg_number,
      pharmacistValid: form.pharmacist_valid_until,
      stockSummary: form.stock_summary,
      stockCount: form.stock_items_count,
      dpdpConsentAt: form.dpdp_consent_at || new Date().toISOString(),
      signaturePngDataUrl: sigUrl || undefined,
      selfieJpegBlob: files.agent_client_selfie?.blob
    });
    setPdfHash(sha256);
    setFiles((prev) => ({
      ...prev,
      agreement_pdf: {
        blob: pdfBlob,
        name: 'agreement.pdf',
        mime: 'application/pdf'
      }
    }));
  };

  const handleShopPhotoLive = async (rawBlob: Blob) => {
    setError(null);
    let photoLat = form.lat;
    let photoLng = form.lng;
    let accuracy = form.gps_accuracy || 15;
    let ts = new Date().toISOString();

    try {
      const pos = await captureCurrentPosition();
      photoLat = pos.lat;
      photoLng = pos.lng;
      accuracy = pos.accuracy;
      ts = pos.timestamp;
    } catch {
      // Offline GPS fallback to shop location if GPS unavailable indoors
    }

    const distanceM = haversineMeters(form.lat, form.lng, photoLat, photoLng);
    setShopPhotoMeta({ lat: photoLat, lng: photoLng, distanceM });

    const watermarked = await burnShopWatermark(rawBlob, {
      shopName: form.shop_name || 'Medical Store',
      lat: photoLat,
      lng: photoLng,
      accuracy,
      timestamp: ts,
      agentId: profile.agent_code || profile.id.slice(0, 8)
    });

    setFiles((prev) => ({
      ...prev,
      shop_photo: { blob: watermarked, name: 'shop_photo.jpg', mime: 'image/jpeg' }
    }));
    setPreviews((prev) => ({ ...prev, shop_photo: URL.createObjectURL(watermarked) }));
  };

  const validateAndGoNext = async () => {
    setError(null);
    if (step === 1) {
      const res = shopStepSchema.safeParse(form);
      if (!res.success) {
        setError(res.error.issues[0]?.message || 'Check shop fields');
        return;
      }
    } else if (step === 2) {
      const res = licenceStepSchema.safeParse(form);
      if (!res.success) {
        setError(res.error.issues[0]?.message || 'Check drug licence fields');
        return;
      }
    } else if (step === 3) {
      const res = pharmacistStepSchema.safeParse(form);
      if (!res.success) {
        setError(res.error.issues[0]?.message || 'Check pharmacist details');
        return;
      }
    } else if (step === 7 && !form.dpdp_consent_accepted) {
      setError('DPDP Act 2023 consent checkbox is mandatory before saving.');
      return;
    }

    const next = Math.min(8, step + 1);
    setStep(next);
    await saveDraft(next, form);
  };

  const handleFinalSubmit = async () => {
    if (!form.dpdp_consent_accepted) {
      setError('DPDP Consent is required.');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const clientId = crypto.randomUUID();
      const token = generateClientToken(6);
      const nowIso = new Date().toISOString();

      // Re-generate final PDF embedding the actual token
      const finalFiles = { ...files };
      let finalPdfHash = pdfHash || undefined;
      if (finalFiles.signature || signatureDataUrl) {
        const { pdfBlob, sha256 } = await generateAgreementPdf({
          token,
          shopName: form.shop_name,
          ownerName: form.owner_name,
          licenceHolderName: form.licence_holder_name,
          phone: form.phone,
          email: form.email,
          address: form.address,
          district: `${form.district}, ${form.state}, ${form.country}`,
          lat: form.lat,
          lng: form.lng,
          capturedAt: form.captured_at,
          form20Number: form.form20_number,
          form20Valid: form.form20_valid_until,
          form21Number: form.form21_number,
          form21Valid: form.form21_valid_until,
          form20bNumber: form.form20b_number,
          form21bNumber: form.form21b_number,
          pharmacistName: form.pharmacist_name,
          pharmacistReg: form.pharmacist_reg_number,
          pharmacistValid: form.pharmacist_valid_until,
          stockSummary: form.stock_summary,
          stockCount: form.stock_items_count,
          dpdpConsentAt: form.dpdp_consent_at || nowIso,
          signaturePngDataUrl: signatureDataUrl || undefined,
          selfieJpegBlob: finalFiles.agent_client_selfie?.blob
        });
        finalPdfHash = sha256;
        finalFiles.agreement_pdf = { blob: pdfBlob, name: `${token}_agreement.pdf`, mime: 'application/pdf' };
      }

      const record: LocalClientRecord = {
        id: clientId,
        token,
        agent_id: profile.id,
        shop_name: form.shop_name,
        owner_name: form.owner_name,
        licence_holder_name: form.licence_holder_name,
        phone: form.phone,
        email: form.email || undefined,
        address: form.address,
        country: form.country,
        state: form.state,
        district: form.district,
        lat: form.lat,
        lng: form.lng,
        gps_accuracy: form.gps_accuracy,
        captured_at: form.captured_at,
        form20_number: form.form20_number,
        form20_valid_until: form.form20_valid_until,
        form21_number: form.form21_number,
        form21_valid_until: form.form21_valid_until,
        form20b_number: form.form20b_number || undefined,
        form20b_valid_until: form.form20b_valid_until || undefined,
        form21b_number: form.form21b_number || undefined,
        form21b_valid_until: form.form21b_valid_until || undefined,
        fsda_checklist_answers: form.fsda_checklist_answers,
        pharmacist_name: form.pharmacist_name,
        pharmacist_reg_number: form.pharmacist_reg_number,
        pharmacist_valid_until: form.pharmacist_valid_until,
        stock_summary: form.stock_summary,
        stock_last_updated: form.stock_last_updated,
        stock_items_count: form.stock_items_count,
        stock_csv_preview: form.stock_csv_preview,
        agreement_pdf_sha256: finalPdfHash,
        shop_photo_lat: shopPhotoMeta?.lat,
        shop_photo_lng: shopPhotoMeta?.lng,
        shop_photo_distance_m: shopPhotoMeta?.distanceM,
        dpdp_consent_accepted: true,
        dpdp_consent_at: form.dpdp_consent_at || nowIso,
        pipeline_stage: 'Registered',
        audit_checklist_state: {},
        updated_at: nowIso,
        created_at: nowIso,
        sync_status: 'pending'
      };

      await db.clients.put(record);
      await enqueueClientForSync(clientId);

      // Persist every captured blob to IndexedDB first
      for (const [docType, fileEntry] of Object.entries(finalFiles)) {
        if (!fileEntry) continue;
        const fileId = crypto.randomUUID();
        const fileRow: LocalFileBlob = {
          id: fileId,
          client_id: clientId,
          doc_type: docType as DocType,
          file_name: fileEntry.name,
          mime_type: fileEntry.mime,
          file_size_bytes: fileEntry.blob.size,
          blob: fileEntry.blob,
          sha256_hash: docType === 'agreement_pdf' ? finalPdfHash : undefined,
          captured_at: nowIso,
          sync_status: 'pending'
        };
        await db.files.put(fileRow);
        await enqueueFileForSync(fileId, clientId);
      }

      await db.wizardDraft.delete('current_draft');
      setCompletedToken({
        token,
        date: new Date(nowIso).toLocaleDateString('en-IN', {
          day: '2-digit',
          month: 'short',
          year: 'numeric'
        })
      });
      onRegistered(record);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save client offline');
    } finally {
      setSubmitting(false);
    }
  };

  const resetForNewClient = () => {
    setCompletedToken(null);
    setForm(initialFormState());
    setFiles({});
    setPreviews({});
    setSignatureDataUrl(null);
    setPdfHash(null);
    setShopPhotoMeta(null);
    setStep(1);
  };

  if (completedToken) {
    return (
      <div className="mx-auto max-w-lg rounded-2xl border-2 border-emerald-500 bg-white p-6 text-center shadow-sm">
        <CheckCircle2 className="mx-auto h-12 w-12 text-emerald-600" />
        <h2 className="mt-2 text-lg font-bold text-slate-900">Pharmacy Registered Offline</h2>
        <p className="mt-1 text-xs text-slate-600">{t(lang, 'tokenDiaryNote')}</p>
        <div className="my-5 rounded-2xl bg-brand-900 px-6 py-5 text-white">
          <div className="font-mono text-5xl font-black tracking-[0.25em]">
            {completedToken.token}
          </div>
          <div className="mt-2 text-sm font-semibold text-brand-100">
            Date: {completedToken.date}
          </div>
        </div>
        <p className="mb-4 text-xs text-amber-800">
          Saved safely in IndexedDB. Tap &ldquo;{t(lang, 'updateRecords')}&rdquo; when online to
          upload and verify final token.
        </p>
        <button
          type="button"
          onClick={resetForNewClient}
          className="w-full rounded-xl bg-brand-700 py-3 text-sm font-semibold text-white hover:bg-brand-800"
        >
          Register Next Pharmacy
        </button>
      </div>
    );
  }

  const stepLabels = [
    t(lang, 'stepShop'),
    t(lang, 'stepLicences'),
    t(lang, 'stepPharmacist'),
    t(lang, 'stepStock'),
    t(lang, 'stepAgreement'),
    t(lang, 'stepShopPhoto'),
    t(lang, 'stepDpdp'),
    t(lang, 'stepReview')
  ];

  return (
    <div className="mx-auto max-w-2xl space-y-4">
      {/* Step indicator */}
      <div className="rounded-2xl border border-slate-200 bg-white p-3">
        <div className="mb-2 flex items-center justify-between text-xs font-semibold text-slate-700">
          <span>{stepLabels[step - 1]}</span>
          <span className="text-brand-700">
            {step} / 8 {draftNote && `• ${draftNote}`}
          </span>
        </div>
        <div className="grid grid-cols-8 gap-1">
          {stepLabels.map((_, idx) => (
            <button
              key={idx}
              type="button"
              onClick={() => setStep(idx + 1)}
              className={`h-2 rounded-full transition ${
                idx + 1 <= step ? 'bg-brand-700' : 'bg-slate-200'
              }`}
              aria-label={`Step ${idx + 1}`}
            />
          ))}
        </div>
      </div>

      {/* NO AADHAAR BANNER */}
      <div className="flex items-start gap-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs font-medium text-amber-900">
        <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
        <span>{t(lang, 'noAadhaarNotice')}</span>
      </div>

      <div className="animate-slide-up rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        {/* STEP 1: SHOP & GPS */}
        {step === 1 && (
          <div className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">Shop Name *</label>
                <input
                  value={form.shop_name}
                  onChange={(e) => updateField('shop_name', e.target.value)}
                  placeholder="Shri Ram Medical Store"
                  className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm focus:border-brand-600 focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">Owner Name *</label>
                <input
                  value={form.owner_name}
                  onChange={(e) => updateField('owner_name', e.target.value)}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm focus:border-brand-600 focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">Licence Holder Name *</label>
                <input
                  value={form.licence_holder_name}
                  onChange={(e) => updateField('licence_holder_name', e.target.value)}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm focus:border-brand-600 focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">Contact Mobile (10-digit) *</label>
                <input
                  type="tel"
                  value={form.phone}
                  onChange={(e) => updateField('phone', e.target.value)}
                  placeholder="9876543210"
                  className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm focus:border-brand-600 focus:outline-none"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-semibold text-slate-700">Email (optional)</label>
                <input
                  type="email"
                  value={form.email}
                  onChange={(e) => updateField('email', e.target.value)}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm focus:border-brand-600 focus:outline-none"
                />
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-3">
              <SearchableSelect
                label="Country *"
                value={form.country}
                options={COUNTRIES}
                onChange={(val) => {
                  const nextStates = STATES_BY_COUNTRY[val] || [];
                  const nextState = nextStates[0] || '';
                  const nextCities = CITIES_BY_STATE[nextState] || [];
                  setForm((prev) => ({
                    ...prev,
                    country: val,
                    state: nextState,
                    district: nextCities[0] || ''
                  }));
                }}
              />
              <SearchableSelect
                label="State *"
                value={form.state}
                options={STATES_BY_COUNTRY[form.country] || []}
                placeholder="Search state..."
                onChange={(val) => {
                  const nextCities = CITIES_BY_STATE[val] || [];
                  setForm((prev) => ({
                    ...prev,
                    state: val,
                    district: nextCities[0] || ''
                  }));
                }}
              />
              <SearchableSelect
                label="City / District *"
                value={form.district}
                options={CITIES_BY_STATE[form.state] || []}
                placeholder="Search city / district..."
                onChange={(val) => updateField('district', val)}
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold">Full Shop Address *</label>
              <textarea
                rows={2}
                value={form.address}
                onChange={(e) => updateField('address', e.target.value)}
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
              />
            </div>

            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs text-slate-700">
                  <div className="flex items-center gap-1 font-semibold">
                    <MapPin className="h-3.5 w-3.5 text-brand-700" />
                    GPS: {form.lat.toFixed(6)}, {form.lng.toFixed(6)} (±{form.gps_accuracy}m)
                  </div>
                  <div className="text-[11px] text-slate-500">
                    Captured: {new Date(form.captured_at).toLocaleString('en-IN')}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleRefreshGps}
                  disabled={gpsBusy}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-brand-700 px-3 py-1.5 text-xs font-semibold text-white"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${gpsBusy ? 'animate-spin' : ''}`} />
                  {t(lang, 'refreshLocation')}
                </button>
              </div>
              <LeafletMap
                center={[form.lat, form.lng]}
                heightClass="h-44"
                markers={[
                  {
                    id: 'draft',
                    lat: form.lat,
                    lng: form.lng,
                    title: form.shop_name || 'Shop Location'
                  }
                ]}
              />
            </div>
          </div>
        )}

        {/* STEP 2: LICENCES & FSDA CHECKLIST */}
        {step === 2 && (
          <div className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2">
              {(
                [
                  ['form20', 'Form 20 (Retail) *', 'form20_number', 'form20_valid_until'],
                  ['form21', 'Form 21 (Retail) *', 'form21_number', 'form21_valid_until'],
                  ['form20b', 'Form 20B (Wholesale, optional)', 'form20b_number', 'form20b_valid_until'],
                  ['form21b', 'Form 21B (Wholesale, optional)', 'form21b_number', 'form21b_valid_until']
                ] as const
              ).map(([docType, label, numKey, dateKey]) => (
                <div key={docType} className="space-y-2 rounded-xl border border-slate-200 p-3">
                  <div className="text-xs font-bold text-slate-800">{label}</div>
                  <input
                    value={form[numKey]}
                    onChange={(e) => updateField(numKey, e.target.value)}
                    placeholder="Licence No (e.g. UP32/20/2024/0012)"
                    className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                  />
                  <input
                    type="date"
                    value={form[dateKey]}
                    onChange={(e) => updateField(dateKey, e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                  />
                  <label className="flex cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-dashed border-slate-300 bg-slate-50 px-2 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100">
                    <Upload className="h-3.5 w-3.5" />
                    {files[docType] ? `Attached (${Math.round(files[docType]!.blob.size / 1024)} KB)` : 'Upload / Capture'}
                    <input
                      type="file"
                      accept="image/*,application/pdf"
                      capture="environment"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) handleFileUpload(docType, f);
                      }}
                    />
                  </label>
                </div>
              ))}
            </div>

            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
              <h3 className="mb-2 text-xs font-bold uppercase tracking-wide text-slate-700">
                UP FSDA Dynamic Compliance Checklist
              </h3>
              <div className="space-y-2">
                {activeChecklist.map((item) => (
                  <label key={item.id} className="flex items-start gap-2 text-xs text-slate-800">
                    <input
                      type="checkbox"
                      checked={Boolean(form.fsda_checklist_answers[item.code])}
                      onChange={(e) =>
                        updateField('fsda_checklist_answers', {
                          ...form.fsda_checklist_answers,
                          [item.code]: e.target.checked
                        })
                      }
                      className="mt-0.5 h-4 w-4 accent-brand-700"
                    />
                    <span>
                      {lang === 'hi' ? item.title_hi : item.title_en}
                      {item.notice_reference && (
                        <span className="ml-1 text-[10px] text-slate-500">
                          ({item.notice_reference})
                        </span>
                      )}
                    </span>
                  </label>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* STEP 3: PHARMACIST */}
        {step === 3 && (
          <div className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-semibold">Registered Pharmacist Name *</label>
                <input
                  value={form.pharmacist_name}
                  onChange={(e) => updateField('pharmacist_name', e.target.value)}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold">UP Pharmacy Council Reg No *</label>
                <input
                  value={form.pharmacist_reg_number}
                  onChange={(e) => updateField('pharmacist_reg_number', e.target.value)}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold">Registration Valid Until *</label>
                <input
                  type="date"
                  value={form.pharmacist_valid_until}
                  onChange={(e) => updateField('pharmacist_valid_until', e.target.value)}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold">Pharmacist Certificate</label>
                <label className="flex cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-dashed border-slate-300 bg-slate-50 px-3 py-2.5 text-xs font-medium">
                  <Upload className="h-4 w-4" />
                  {files.pharmacist_cert
                    ? `Uploaded (${Math.round(files.pharmacist_cert.blob.size / 1024)} KB)`
                    : 'Upload / Capture Certificate'}
                  <input
                    type="file"
                    accept="image/*,application/pdf"
                    capture="environment"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) handleFileUpload('pharmacist_cert', f);
                    }}
                  />
                </label>
              </div>
            </div>

            <LiveCameraCapture
              label="Live Pharmacist Photo (In-App Camera)"
              facingMode="user"
              requireFaceCheck
              previewUrl={previews.pharmacist_photo}
              onCapture={async (blob) => {
                const compressed = await compressImageBlob(blob);
                setFiles((prev) => ({
                  ...prev,
                  pharmacist_photo: {
                    blob: compressed,
                    name: 'pharmacist_live.jpg',
                    mime: 'image/jpeg'
                  }
                }));
                setPreviews((prev) => ({
                  ...prev,
                  pharmacist_photo: URL.createObjectURL(compressed)
                }));
              }}
            />
          </div>
        )}

        {/* STEP 4: STOCK INFO + CSV */}
        {step === 4 && (
          <div className="space-y-3">
            <div>
              <label className="mb-1 block text-xs font-semibold">Stock Summary / Categories</label>
              <textarea
                rows={2}
                value={form.stock_summary}
                onChange={(e) => updateField('stock_summary', e.target.value)}
                placeholder="Allopathic retail, OTC, cold-chain insulin, baby care..."
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-semibold">Stock Last Updated Date</label>
                <input
                  type="date"
                  value={form.stock_last_updated}
                  onChange={(e) => updateField('stock_last_updated', e.target.value)}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold">
                  Upload Stock CSV (name, batch, expiry, qty)
                </label>
                <input
                  type="file"
                  accept=".csv,text/csv"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) handleStockCsvUpload(f);
                  }}
                  className="w-full rounded-xl border border-slate-300 p-2 text-xs"
                />
              </div>
            </div>

            {form.stock_csv_preview.length > 0 && (
              <div className="overflow-x-auto rounded-xl border border-slate-200">
                <div className="bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700">
                  Imported {form.stock_items_count} rows (showing first {form.stock_csv_preview.length})
                </div>
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-100 text-slate-600">
                    <tr>
                      <th className="p-2">Name</th>
                      <th className="p-2">Batch</th>
                      <th className="p-2">Expiry</th>
                      <th className="p-2">Qty</th>
                    </tr>
                  </thead>
                  <tbody>
                    {form.stock_csv_preview.slice(0, 5).map((r, i) => (
                      <tr key={i} className="border-t border-slate-100">
                        <td className="p-2">{r.name}</td>
                        <td className="p-2">{r.batch}</td>
                        <td className="p-2">{r.expiry}</td>
                        <td className="p-2">{r.qty}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {/* STEP 5: AGREEMENT PDF + SIGNATURE + SELFIE */}
        {step === 5 && (
          <div className="space-y-4">
            <div>
              <div className="mb-1 flex items-center justify-between">
                <label className="text-xs font-semibold">Client Signature Pad</label>
                <button
                  type="button"
                  onClick={() => {
                    sigPadRef.current?.clear();
                    setSignatureDataUrl(null);
                  }}
                  className="text-xs font-semibold text-brand-700"
                >
                  {t(lang, 'clearSignature')}
                </button>
              </div>
              <canvas
                ref={sigCanvasRef}
                className="h-36 w-full touch-none rounded-xl border border-slate-300 bg-white"
              />
            </div>

            <LiveCameraCapture
              label="Live Selfie: Field Agent + Client Signing"
              facingMode="user"
              previewUrl={previews.agent_client_selfie}
              onCapture={async (blob) => {
                const compressed = await compressImageBlob(blob);
                setFiles((prev) => ({
                  ...prev,
                  agent_client_selfie: {
                    blob: compressed,
                    name: 'agent_client_selfie.jpg',
                    mime: 'image/jpeg'
                  }
                }));
                setPreviews((prev) => ({
                  ...prev,
                  agent_client_selfie: URL.createObjectURL(compressed)
                }));
              }}
            />

            <button
              type="button"
              onClick={handleGeneratePdf}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-slate-900 py-2.5 text-sm font-semibold text-white"
            >
              <FileText className="h-4 w-4" />
              {t(lang, 'generatePdf')}
            </button>

            {pdfHash && (
              <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-900">
                <div className="font-bold">PDF Generated & Hashed (SHA-256)</div>
                <div className="mt-1 break-all font-mono text-[11px]">{pdfHash}</div>
              </div>
            )}
          </div>
        )}

        {/* STEP 6: LIVE SHOP PHOTO WITH WATERMARK */}
        {step === 6 && (
          <div className="space-y-3">
            <div className="rounded-xl border border-brand-200 bg-brand-50 p-2.5 text-xs font-semibold text-brand-900">
              {t(lang, 'liveCameraOnly')}
            </div>

            <LiveCameraCapture
              label="Capture Shop Front Photo (Watermarked with GPS & Agent ID)"
              facingMode="environment"
              previewUrl={previews.shop_photo}
              onCapture={handleShopPhotoLive}
            />

            {shopPhotoMeta && (
              <div
                className={`rounded-xl border p-3 text-xs ${
                  shopPhotoMeta.distanceM > 100
                    ? 'border-rose-300 bg-rose-50 text-rose-900'
                    : 'border-emerald-200 bg-emerald-50 text-emerald-900'
                }`}
              >
                <div className="flex items-center gap-1.5 font-bold">
                  {shopPhotoMeta.distanceM > 100 && <AlertTriangle className="h-4 w-4" />}
                  Distance from shop GPS: {shopPhotoMeta.distanceM} m
                </div>
                {shopPhotoMeta.distanceM > 100 && (
                  <p className="mt-1 font-medium">{t(lang, 'photoDistanceWarn')}</p>
                )}
              </div>
            )}
          </div>
        )}

        {/* STEP 7: DPDP CONSENT */}
        {step === 7 && (
          <div className="space-y-4">
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-xs leading-relaxed text-slate-800">
              <div className="mb-2 font-bold text-slate-900">
                Digital Personal Data Protection (DPDP) Act 2023 Notice
              </div>
              <p>{t(lang, 'dpdpConsentText')}</p>
            </div>
            <label className="flex cursor-pointer items-start gap-3 rounded-xl border-2 border-brand-600 bg-brand-50 p-3 text-sm font-semibold text-brand-950">
              <input
                type="checkbox"
                checked={form.dpdp_consent_accepted}
                onChange={(e) => {
                  const checked = e.target.checked;
                  setForm((prev) => ({
                    ...prev,
                    dpdp_consent_accepted: checked,
                    dpdp_consent_at: checked ? new Date().toISOString() : ''
                  }));
                }}
                className="mt-1 h-5 w-5 accent-brand-700"
              />
              <span>
                I accept the DPDP Act 2023 consent terms and confirm no Aadhaar was collected.
                {form.dpdp_consent_at && (
                  <span className="mt-1 block text-xs font-normal text-brand-800">
                    Timestamp: {new Date(form.dpdp_consent_at).toLocaleString('en-IN')}
                  </span>
                )}
              </span>
            </label>
          </div>
        )}

        {/* STEP 8: REVIEW & REGISTER */}
        {step === 8 && (
          <div className="space-y-3 text-xs">
            <h3 className="text-sm font-bold text-slate-900">Review Onboarding Summary</h3>
            <div className="grid gap-2 rounded-xl bg-slate-50 p-3 sm:grid-cols-2">
              <div><strong>Shop:</strong> {form.shop_name}</div>
              <div><strong>Owner:</strong> {form.owner_name}</div>
              <div><strong>Phone:</strong> {form.phone}</div>
              <div><strong>District:</strong> {form.district}</div>
              <div><strong>Form 20 / 21:</strong> {form.form20_number} / {form.form21_number}</div>
              <div><strong>Pharmacist:</strong> {form.pharmacist_name} ({form.pharmacist_reg_number})</div>
              <div><strong>Stock Items:</strong> {form.stock_items_count}</div>
              <div><strong>Attachments:</strong> {Object.keys(files).length} files ready</div>
              <div className="sm:col-span-2">
                <strong>DPDP Consent:</strong>{' '}
                {form.dpdp_consent_accepted ? `Accepted (${form.dpdp_consent_at})` : 'Missing'}
              </div>
            </div>
            <button
              type="button"
              disabled={submitting}
              onClick={handleFinalSubmit}
              className="w-full rounded-xl bg-emerald-600 py-3 text-sm font-bold text-white hover:bg-emerald-700 disabled:opacity-50"
            >
              {submitting ? 'Saving...' : t(lang, 'registerAndVerify')}
            </button>
          </div>
        )}

        {error && (
          <p className="mt-3 rounded-xl bg-rose-50 p-2.5 text-xs font-semibold text-rose-700">
            {error}
          </p>
        )}

        {/* Navigation buttons */}
        <div className="mt-5 flex items-center justify-between border-t border-slate-100 pt-3">
          <button
            type="button"
            disabled={step === 1}
            onClick={() => setStep((s) => Math.max(1, s - 1))}
            className="rounded-xl border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700 disabled:opacity-40"
          >
            {t(lang, 'prev')}
          </button>
          {step < 8 && (
            <button
              type="button"
              onClick={validateAndGoNext}
              className="rounded-xl bg-brand-700 px-5 py-2 text-xs font-semibold text-white hover:bg-brand-800"
            >
              {t(lang, 'next')}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
