# Agent C — transactional emails for the agency (Sonnet)

First read `docs/progetti-agenzia/prompts/_comune.md` and follow it. DESIGN.md section «Email:
modulo unico e layout HTML» is your spec.

## Goal

Every email the CRM sends (8 kinds, listed in DESIGN) goes through one module with a branded HTML
layout plus a plain-text alternative, and every text is rewritten for a web agency. Admins can
preview each email and send themselves a test from Impostazioni.

## You own

- new `src/server/email/**` (`layout.ts`, `brand.ts`, `send.ts`, `catalog.ts`, index if useful)
- the **sending code** in `src/server/status.ts`, `quote.ts`, `signature.ts`, `receipt-email.ts`,
  `notify.ts`, `renewal-reminders.ts`, and `buildShareEmail` + its caller in
  `src/server/files/shares.ts` (agent A finished these files; change only what emails need)
- `src/domain/default-templates.ts` (all status templates + quote template texts),
  `src/domain/templates.ts` (placeholder rendering, if it needs a helper), the `renewals.subject`
  and `renewals.body` strings in `src/domain/defaults.ts` (nothing else in that file)
- `src/components/settings/messages-editor.tsx`, `placeholders.tsx`, `renewals-editor.tsx`,
  `renewals-resend-button.tsx`, new components under `src/components/settings/email-*`
- `src/app/(app)/impostazioni/messaggi/**`, `src/app/(app)/impostazioni/rinnovi/**` (new
  `actions.ts` files there for preview/test send; do not edit `impostazioni/actions.ts`)
- unit tests: new `tests/unit/email-*.test.ts`, and the email assertions in existing tests for the
  files above (`notify`, `renewal-reminders`, `quote`, `status`, `signature`, `shares-create`,
  receipt email…)

## Work

1. `layout.ts` / `brand.ts` / `send.ts` exactly as DESIGN. Pure functions, no network, no remote
   images. Inline CSS only; max width 600 px; system font stack; brand colour `#5b2be0`; buttons as
   tables (Outlook-safe). Escape all dynamic text; linkify only `http(s)://` URLs. Text part always
   present and readable. Export a `Brand` built from `settings.company`.
2. Route all 8 senders through `send.ts` (`html` + `text`). Keep behaviour intact: recipients, BCC
   rules of renewals, attachments (PDF scheda progetto on email 3), error handling, `emailStatus`
   recording, outbox format (it already stores `html`).
3. Rewrite texts (agency tone: warm, professional, short; «Lei»; one clear action; sign
   «Il team di {{azienda}}»):
   - 10 status templates (email + WhatsApp) with the placeholders in DESIGN; e.g. brief: «Abbiamo
     ricevuto il brief del progetto {{progetto}}…», in_revisione: «il progetto è pronto per la Sua
     revisione: ci faccia sapere osservazioni e modifiche…», online: «{{progetto}} è online!…»,
     chiuso: thanks + reminder that renewals/maintenance are handled by us.
   - quote/proposal email: «proposta» wording, amount + detail + approve link.
   - scheda progetto email (ex receipt), sign-link email, share email («Le abbiamo condiviso dei
     file»: list, expiry, password hint if any, download button), team notification (subject
     prefix stays as today if tests rely on it; footer «Notifica automatica del CRM inKarma»),
     renewal reminder (services/domains list, total + IVA, «se ha già provveduto può ignorare»).
   - `emailEnabled` defaults per DESIGN.
4. `catalog.ts`: `EMAIL_KINDS` with sample data (customer «Mario Rossi», project «Nuovo sito
   Rossi Arredamenti», code `WEB-2026-0001`, amount 2.400,00 €…). Server actions (admin only, same
   session checks as the other settings actions): `previewEmailAction(kind, draft?)` →
   `{ subject, html, text }` rendering the *unsaved* text the admin is editing when given, and
   `sendTestEmailAction(kind, draft?)` → sends to the logged-in user's email with subject prefix
   `[Prova] `, returns ok/error message. Rate-limit test sends (max 10 per user per 10 minutes, in
   memory on `globalThis`).
5. UI in Impostazioni › Messaggi: for each status template and the proposal, a «Anteprima» button
   opening a dialog with the subject and the HTML in `<iframe sandbox="" srcDoc=…>` (no scripts,
   no same-origin), a tab «Testo» showing the text part, and «Invia una prova a me». A section
   «Altre email» lists the non-editable kinds (scheda, firma, file condivisi, notifica al team) with
   preview + test. The placeholders help (`placeholders.tsx`) lists the new placeholders with an
   Italian description. Renewals editor: its existing test send uses the new layout; add the same
   preview dialog.
6. Tests: `layout` (escape `<script>` and `"`, linkify, button rendered and in text, empty company
   fields omitted, preheader hidden), each sender produces html+text with the expected button URL,
   template validation still rejects unknown placeholders, test-send action refuses non-admins and
   respects the rate limit, renewal BCC unchanged.

## Done when

Your vitest files and the existing tests of the files you touched pass; `grep -rn "Dataflow\|dispositivo\|pratica" src/server/email src/domain/default-templates.ts src/server/notify.ts src/server/files/shares.ts`
is empty; tsc clean for your paths.
