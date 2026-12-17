import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';

export interface AgreementPdfInput {
  token: string;
  shopName: string;
  ownerName: string;
  licenceHolderName: string;
  phone: string;
  email?: string;
  address: string;
  district: string;
  lat: number;
  lng: number;
  capturedAt: string;
  form20Number: string;
  form20Valid: string;
  form21Number: string;
  form21Valid: string;
  form20bNumber?: string;
  form21bNumber?: string;
  pharmacistName: string;
  pharmacistReg: string;
  pharmacistValid: string;
  stockSummary?: string;
  stockCount: number;
  dpdpConsentAt?: string;
  signaturePngDataUrl?: string;
  selfieJpegBlob?: Blob;
}

function toStrictArrayBuffer(buffer: ArrayBuffer | Uint8Array): ArrayBuffer {
  const view = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  const copy = new Uint8Array(new ArrayBuffer(view.byteLength));
  copy.set(view);
  return copy.buffer;
}

export async function sha256Hex(buffer: ArrayBuffer | Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', toStrictArrayBuffer(buffer));
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export async function generateAgreementPdf(
  input: AgreementPdfInput
): Promise<{ pdfBlob: Blob; sha256: string }> {
  const doc = await PDFDocument.create();
  const page = doc.addPage([595.28, 841.89]); // A4
  const fontBold = await doc.embedFont(StandardFonts.HelveticaBold);
  const fontReg = await doc.embedFont(StandardFonts.Helvetica);

  const margin = 42;
  let y = 795;

  const drawText = (text: string, size = 10, bold = false, color = rgb(0.1, 0.14, 0.2)) => {
    page.drawText(text.slice(0, 95), {
      x: margin,
      y,
      size,
      font: bold ? fontBold : fontReg,
      color
    });
    y -= size + 6;
  };

  // Header Banner
  page.drawRectangle({
    x: 0,
    y: 760,
    width: 595.28,
    height: 82,
    color: rgb(0.06, 0.46, 0.43)
  });
  page.drawText('HMorix Pharma — Consultation & Compliance Agreement', {
    x: margin,
    y: 805,
    size: 16,
    font: fontBold,
    color: rgb(1, 1, 1)
  });
  page.drawText(
    `UP FSDA & DPDP Act 2023 Onboarding | Token: ${input.token} | Date: ${new Date(input.capturedAt).toLocaleDateString('en-IN')}`,
    {
      x: margin,
      y: 780,
      size: 10,
      font: fontReg,
      color: rgb(0.88, 0.98, 0.96)
    }
  );

  y = 735;
  drawText('1. PHARMACY & OWNER DETAILS', 11, true, rgb(0.06, 0.46, 0.43));
  drawText(`Shop Name: ${input.shopName}`);
  drawText(`Owner Name: ${input.ownerName} | Licence Holder: ${input.licenceHolderName}`);
  drawText(`Contact: ${input.phone} | Email: ${input.email || 'N/A'}`);
  drawText(`Address: ${input.address}, ${input.district}`);
  drawText(`Recorded GPS: ${input.lat.toFixed(6)}, ${input.lng.toFixed(6)} at ${input.capturedAt}`);
  y -= 6;

  drawText('2. UP FSDA DRUG LICENCE DETAILS', 11, true, rgb(0.06, 0.46, 0.43));
  drawText(`Form 20 (Retail): ${input.form20Number} (Valid until: ${input.form20Valid})`);
  drawText(`Form 21 (Retail): ${input.form21Number} (Valid until: ${input.form21Valid})`);
  if (input.form20bNumber || input.form21bNumber) {
    drawText(
      `Wholesale Form 20B: ${input.form20bNumber || 'N/A'} | Form 21B: ${input.form21bNumber || 'N/A'}`
    );
  }
  y -= 6;

  drawText('3. REGISTERED PHARMACIST & STOCK', 11, true, rgb(0.06, 0.46, 0.43));
  drawText(
    `Pharmacist: ${input.pharmacistName} | Reg No: ${input.pharmacistReg} (Valid: ${input.pharmacistValid})`
  );
  drawText(`Stock Items Imported: ${input.stockCount} | Summary: ${input.stockSummary || 'Standard retail stock'}`);
  y -= 6;

  drawText('4. DPDP ACT 2023 CONSENT & TERMS', 11, true, rgb(0.06, 0.46, 0.43));
  drawText(
    'The Pharmacy Owner authorizes HMorix to build and maintain a UP FSDA-compliant website and client portal.'
  );
  drawText(
    'No Aadhaar number has been collected. Schedule H/H1/X drugs will not be promoted unlawfully online.'
  );
  drawText(`Consent Timestamp: ${input.dpdpConsentAt || new Date().toISOString()}`);
  y -= 14;

  // Signature + Selfie boxes
  drawText('5. SIGNATURES & LIVE VERIFICATION', 11, true, rgb(0.06, 0.46, 0.43));
  const boxY = Math.max(120, y - 105);

  if (input.signaturePngDataUrl) {
    const sigBytes = await fetch(input.signaturePngDataUrl).then((r) => r.arrayBuffer());
    const sigImg = await doc.embedPng(sigBytes);
    page.drawImage(sigImg, { x: margin, y: boxY, width: 190, height: 80 });
    page.drawText('Client / Owner Signature', {
      x: margin,
      y: boxY - 14,
      size: 9,
      font: fontReg
    });
  }

  if (input.selfieJpegBlob) {
    const selfieBytes = await input.selfieJpegBlob.arrayBuffer();
    const selfieImg = await doc.embedJpg(selfieBytes);
    page.drawImage(selfieImg, { x: margin + 230, y: boxY, width: 120, height: 90 });
    page.drawText('Agent + Client Live Selfie', {
      x: margin + 230,
      y: boxY - 14,
      size: 9,
      font: fontReg
    });
  }

  const pdfBytes = await doc.save();
  const pdfBuffer = toStrictArrayBuffer(pdfBytes);
  const hash = await sha256Hex(pdfBuffer);
  const pdfBlob = new Blob([pdfBuffer], { type: 'application/pdf' });
  return { pdfBlob, sha256: hash };
}
