CE INTERVIEW PWA — REV.2 / DEC.2027
Draft 01 — GitHub Pages deployment package

This folder contains only public website files. It does NOT contain the private Auditor Guidance import file.

FILES
- index.html: application entry point
- app.js: interview workflow, interface, question selection, backup/restore
- bank.js: public Question Bank validation and selection helpers
- storage.js: encrypted IndexedDB vault and encrypted JSON backup/restore
- pdf.js: official two-page Form 001 CE Rev.2 PDF renderer, continuation pages and optional Detailed Interview Annex
- question-bank.json: 700 approved questions and immutable IDs; no Auditor Guidance
- styles.css: interface styling
- manifest.json / sw.js: PWA manifest and online-only service worker
- assets/: original-form page backgrounds, logo and application icons

IMPORTANT
1. Upload only the contents of this folder to the root of a dedicated GitHub repository for CE Interview PWA.
2. Do NOT upload CE_Auditor_Guidance_Private_Import_Rev2.json. It must remain private and be imported after the first PIN setup.
3. Do NOT upload encrypted backup files or candidate records to GitHub.
4. Use HTTPS GitHub Pages. The application is online-only and does not cache interview data or application assets for offline use.
5. The first run creates a local encrypted vault. The four-digit PIN is a convenience control and is not high-assurance protection.
6. Import private Auditor Guidance through Question Bank after unlocking the application.

PWA REVISION: Rev.2 / Dec.2027
QUESTION BANK: 14 competencies / 700 approved questions
STATUS: Draft 01 — not deployed; user acceptance testing required.
