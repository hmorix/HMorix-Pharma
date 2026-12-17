-- HMorix Pharma — Seed Data (FSDA Checklist + Demo Reference)
-- Run AFTER 001_initial_schema.sql

insert into public.fsda_checklist_items (code, title_en, title_hi, category, is_mandatory, sort_order, notice_reference)
values
  ('FSDA_FORM20_21', 'Valid Form 20 & Form 21 Retail Drug Licence displayed prominently', 'वैध फॉर्म 20 और फॉर्म 21 खुदरा दवा लाइसेंस स्पष्ट रूप से प्रदर्शित', 'licence', true, 1, 'UP FSDA Rule 62 / Drugs & Cosmetics Act'),
  ('FSDA_FORM20B_21B', 'Form 20B / 21B verified if wholesale billing is active', 'यदि थोक बिक्री है तो फॉर्म 20B / 21B सत्यापित', 'licence', false, 2, 'UP FSDA Wholesale Rule 61(2)'),
  ('FSDA_PHARMACIST_PRESENCE', 'Registered Pharmacist active on UP Pharmacy Council & present', 'पंजीकृत फार्मासिस्ट यूपी फार्मेसी काउंसिल में सक्रिय और उपस्थित', 'pharmacist', true, 3, 'Section 42 Pharmacy Act 1948'),
  ('FSDA_COLD_STORAGE', 'Refrigerator / Cold-chain compliance for Schedule C & C1 drugs', 'शेड्यूल C और C1 दवाओं के लिए फ्रिज / कोल्ड-चेन अनुपालन', 'stock', true, 4, 'Schedule N Storage Norms'),
  ('FSDA_H1_REGISTER', 'Schedule H / H1 / X prescription register maintained', 'शेड्यूल H / H1 / X प्रिस्क्रिप्शन रजिस्टर संधारित', 'stock', true, 5, 'Rule 65(3) D&C Rules'),
  ('FSDA_WEBSITE_FOOTER', 'Website displays Drug Licence No., Pharmacist Name & Store Address', 'वेबसाइट फुटर में ड्रग लाइसेंस नंबर, फार्मासिस्ट नाम और दुकान का पता', 'website', true, 6, 'UP FSDA E-Info Circular 2024'),
  ('FSDA_NO_SCHEDULE_X_ONLINE', 'No online sale/advertising of Schedule H, H1, X without Rx', 'बिना डॉक्टर पर्चे के शेड्यूल H, H1, X की ऑनलाइन बिक्री/विज्ञापन नहीं', 'website', true, 7, 'CDSCO & UP FSDA Advisory'),
  ('DPDP_CONSENT_NOTICE', 'DPDP Act 2023 Bilingual Consent & Privacy Notice obtained', 'DPDP अधिनियम 2023 द्विभाषी सहमति और गोपनीयता सूचना प्राप्त', 'dpdp', true, 8, 'DPDP Act 2023 Sec 5 & 6'),
  ('DPDP_NO_AADHAAR', 'Confirmed NO Aadhaar number collected or stored in portal', 'पुष्टि की गई कि पोर्टल में कोई आधार नंबर एकत्र या संग्रहीत नहीं किया गया', 'dpdp', true, 9, 'DPDP Data Minimization')
on conflict (code) do update set
  title_en = excluded.title_en,
  title_hi = excluded.title_hi,
  category = excluded.category,
  is_mandatory = excluded.is_mandatory,
  sort_order = excluded.sort_order,
  notice_reference = excluded.notice_reference;
