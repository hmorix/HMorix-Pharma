# HMorix Pharma — Field Onboarding & FSDA/DPDP Compliance Portal

Offline-first mobile web app (PWA + Capacitor Android APK) for onboarding retail pharmacies in **Uttar Pradesh, India** under **UP FSDA** licensing rules and the **DPDP Act 2023**.

## Tech Stack (100% Free Tier Friendly)
- **Frontend**: Vite + React 18 + TypeScript + Tailwind CSS
- **Offline Storage**: Dexie (IndexedDB) + `navigator.storage.persist()` + Workbox PWA
- **Maps**: Leaflet + OpenStreetMap (zero Google Maps API cost)
- **PDF & Hashing**: `pdf-lib` + WebCrypto `SHA-256` + `signature_pad`
- **Backend**: Supabase (Postgres, Auth, Storage, RLS, `pgcrypto` bcrypt PINs)
- **Auth & Biometrics**: Email OTP / Magic Link, Phone + Password (no paid SMS), WebAuthn Fingerprint / Face Unlock, Capacitor Native Biometric (`@capgo/capacitor-native-biometric`), and Live Camera Face Verification
- **Hosting & APK**: Vercel (web/PWA) + GitHub Actions (`.github/workflows/android-apk.yml`)

---

## 1. Supabase Setup (Free Tier)
1. Create a free project at [supabase.com](https://supabase.com).
2. Open **SQL Editor** and run:
   - [`supabase/migrations/001_initial_schema.sql`](supabase/migrations/001_initial_schema.sql)
   - [`supabase/seed.sql`](supabase/seed.sql)
3. In **Authentication -> Providers**:
   - Ensure **Email** provider is enabled (Magic Link / OTP).
4. Create staff users in **Authentication -> Users**, then insert their role rows into `public.profiles` (`super_admin`, `field_agent`, `developer`).
   - For Phone + Password client accounts (no SMS OTP), create the Auth user with email `ph_<10digits>@phone.hmorix.in` and set `profiles.role = 'client'`.

---

## 2. Environment Variables
Copy `.env.example` to `.env`:
```bash
cp .env.example .env
```
Fill in your Supabase **Project URL** and **public `anon` key** (never put `service_role` key in `.env`):
```env
VITE_SUPABASE_URL=https://YOUR_PROJECT.supabase.co
VITE_SUPABASE_ANON_KEY=YOUR_PUBLIC_ANON_KEY
```

---

## 3. Deploying on Vercel from Android / Termux (No Heavy Local Build Needed!)
Because building Vite/Android locally on Termux uses significant RAM, push to GitHub and let **Vercel** & **GitHub Actions** build in the cloud:

1. Create a GitHub repository (e.g. `hmorix-pharma`).
2. Inside Termux (`/root/pharma`):
   ```bash
   git add .
   git commit -m "Initial HMorix Pharma portal"
   git remote add origin https://github.com/YOUR_USERNAME/hmorix-pharma.git
   git push -u origin main
   ```
3. Go to [vercel.com](https://vercel.com) -> **Add New Project** -> Import your GitHub repo.
4. Add Environment Variables in Vercel (for `https://pharma.hmorix.in`):
   - `VITE_SUPABASE_URL`
   - `VITE_SUPABASE_ANON_KEY`
   - `VITE_PUBLIC_SITE_URL` (`https://pharma.hmorix.in`)
   - `SUPABASE_SERVICE_ROLE_KEY` (server-side `/api/admin-create-user` only)
   - `GMAIL_USER` (`hmorix.in@gmail.com`)
   - `GMAIL_APP_PASSWORD` (Google App Password for `nodemailer` SMTP on `/api/*`)
5. **Supabase Custom SMTP (for Auth OTP / Magic Links)**:
   - In Supabase Dashboard -> **Project Settings -> Authentication -> SMTP Settings**, enable Custom SMTP with `smtp.gmail.com`, port `465`, username `hmorix.in@gmail.com`, and your Google App Password.
   - In **Authentication -> URL Configuration**, set **Site URL** to `https://pharma.hmorix.in` and add `https://pharma.hmorix.in/**` to Redirect URLs.
6. Click **Deploy**. Vercel builds `dist/` + `/api/*` serverless functions and hosts your HTTPS PWA automatically (HTTPS is required for GPS, Camera, and WebAuthn Fingerprint/Face Unlock!).

---

## 4. Building the Android APK via GitHub Actions (Zero Termux Gradle Build)
1. In your GitHub repo -> **Settings -> Secrets and variables -> Actions**, add:
   - `VITE_SUPABASE_URL`
   - `VITE_SUPABASE_ANON_KEY`
2. Open the **Actions** tab -> **Build Android APK** -> **Run workflow** (or push to `main`).
3. Download `hmorix-pharma-debug-apk` (`app-debug.apk`) from the workflow run artifacts and install directly on Android!

---

## 5. Running Unit Tests (Fast in Termux)
```bash
npm test
```

---

## Security Verification Checklist
- [x] **RLS Enabled on Every Table**: `profiles`, `staff_security`, `webauthn_credentials`, `fsda_checklist_items`, `clients`, `client_documents`, `client_edit_history`, `sync_conflicts`, `audit_log`, `support_tickets`, `ticket_comments`, `notifications`, `linked_accounts`.
- [x] **Client Data Isolation**: `clients_select`, `docs_select`, `tickets_select`, `linked_accounts_select` restrict `client` role strictly to `client_user_id = auth.uid()`.
- [x] **Private Storage Bucket**: `pharma-docs` has `public = false`, 5 MB limit, MIME allowlist (`image/jpeg`, `image/png`, `image/webp`, `application/pdf`, `text/csv`), accessed via short-lived `createSignedUrl()`.
- [x] **No Secrets in Client**: Only `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` exist in client env. `staff_security.pin_hash` has `deny_all` RLS and is only checked inside `SECURITY DEFINER` Postgres RPCs (`verify_and_advance_stage`, `change_approver_pin`).
- [x] **Approver PIN Hardening**: Default `123456` hashed with `pgcrypto` bcrypt (`gen_salt('bf', 10)`), forced change on first use, 15-minute lockout after 5 wrong attempts.
- [x] **Input Validation (Zod) & DPDP Act 2023**: All registration steps, CSV stock rows, tickets, and linked accounts validated via Zod; Aadhaar references rejected; secret keywords blocked from Linked Accounts Registry.
