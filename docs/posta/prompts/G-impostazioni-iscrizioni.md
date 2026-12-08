# Agent G — mail settings (accounts, AI, knowledge base, skills, rules) and «Iscrizioni»

Read `docs/posta/prompts/_comune.md`, `docs/posta/prompts/_ui.md`, then the reports A, B, C, D in
`docs/posta/reports/`. You work at the same time as E (mail client) and F (composer, approval desk).
Implement UX.md §5 «Iscrizioni» and §6 «Impostazioni».

## You own

- `src/app/(app)/posta/impostazioni/**` (layout with a sub-navigation like `SettingsNav`, admin only
  via `requireAdmin()`; pages: `caselle`, `caselle/nuova`, `caselle/[id]`, `assistente`,
  `conoscenza`, `conoscenza/[id]`, `skill`, `skill/[id]`, `regole`) with their `actions.ts`
- `src/app/(app)/posta/iscrizioni/**` with its `actions.ts` (operators too, filtered by access)
- `src/components/mail/settings/**`, `src/components/mail/subscriptions/**`
- A link to `/posta/impostazioni` in the CRM settings nav (`src/components/settings/settings-nav.tsx`:
  one item «Posta», icon `Mail`)
- `tests/unit/mail-settings-*.test.ts` you create

## Work

1. **Caselle**: list (stamp, name, email, sync state with time and the Italian error, unread, «Apri»),
   reorder (drag with `@dnd-kit` already in the project, plus up/down buttons for keyboard), «Aggiungi
   casella» 3-step wizard exactly as UX.md (preset from `mail.presetHost`, «Prova connessione» that
   tests IMAP and SMTP separately — you need a server function: B exposes IMAP connect through
   `openImap`; D exposes SMTP — if neither exported a «test connection» function, write
   `testAccountConnection` in your `actions.ts` using `openImap(...).listFolders()` and nodemailer
   `verify()` with the CRM's `SMTP_TIMEOUTS`, mapping errors to Italian without hosts/credentials, and
   note it), identity and purpose with the example text, 10-stamp colour picker (radio group with the
   colour names as labels), monogram, users with access. Account page with tabs Generale · Server ·
   Assistente · Notifiche · Cartelle · Zona pericolosa. The password field uses
   `src/components/settings/secret-field.tsx` behaviour («Password salvata» + replace). Model pickers
   use C's `listModels` (searchable combobox with price per million tokens in/out and context length;
   «Predefinito (<nome>)» option = null). Skills assignment with mode «Sempre» / «Quando serve», KB
   docs assignment. «Sincronizza ora» button.
2. **Assistente AI**: key status (`OPENROUTER_API_KEY` present or not — read on the server, never send
   the key), default models, monthly budget with spend bar (C's `budgetState`), base instructions
   editor with «Ripristina testo predefinito», costs report (C's `usageReport`: by account, by kind,
   by model, last runs table), «Prova un modello su un'email» (pick an account + recent message, two
   model pickers, instructions → C's `testModel`, show triage JSON as readable fields and the draft
   side by side), rule suggestions from C's `ruleSuggestions` with «Crea regola» (D's
   `createRuleFromSuggestion`).
3. **Knowledge base**: list (title, scope stamps or «Tutte le caselle», chars + token estimate,
   updated at), editor page (title, scope + accounts, enabled, markdown textarea with a preview —
   render the preview as **text structure** with a tiny safe markdown-to-React renderer you write
   (headings, paragraphs, lists, bold/italic, code) — no HTML injection), upload `.md`/`.txt`, fixed
   warning text from UX.md, per-account total meter.
4. **Skill**: list (name, description, accounts using it, version, enabled), «Carica skill» (file
   input for `SKILL.md` or `.zip` → C's `previewSkillImport` → preview of frontmatter + file list →
   «Salva»), «Scrivi skill» editor (frontmatter fields + body + extra files), assignments to accounts
   with mode, delete with confirmation (shows which accounts use it).
5. **Regole**: ordered list with drag + buttons, editor «Quando … allora …» per DESIGN conditions and
   actions (folder picker per account), enabled toggle, «applicata N volte», «Applica ora alle email
   esistenti (N corrispondenti)» with D's `previewRuleMatches` / `applyRuleNow` and a confirmation.
6. **Iscrizioni** (`/posta/iscrizioni`, normal layout, operators too): the headline sentence and «Rivedi
   le N» from UX.md, table with filters (account, status, only suggested) and row/bulk actions calling
   D's `unsubscribe`, `confirmUnsubscribe`, `keepSubscription`, `blockSender`, `bulkCleanup`; the spam
   refusal shown as a disabled button with the explanation as visible text (not only a tooltip);
   http-only method opens the URL in a new tab (`rel="noopener noreferrer"`) and shows the
   «Hai completato la disiscrizione sul sito?» Sì/No; mailto asks confirmation showing recipient and
   subject before sending; per-row result messages from UX.md; stacked rows on mobile; «Continua a
   scriverti: blocca?» for `seenAfterAt`.

## Report

`docs/posta/reports/G.md`: pages, actions, server functions you had to add yourself, gaps.

## Notes from the coordinator (after reports C and D)

- Rule conditions include `fromAddress` (exact sender, label «Mittente esatto») besides
  `fromContains` («Il mittente contiene»). Blocks and suggestions create `fromAddress` rules.
- `listModels`, `usageReport` and `previewSkillImport` do **not** check the role: your actions call
  `requireAdmin()` first (always, anyway).
- A suggested sender may carry a `refusal` (spam/phishing): «Disiscrivi» disabled with the reason as
  visible text, also inside «Rivedi le N».
- `mail.maxAttachmentsMb` accepts 1–25.
- `unsubscribe` returns failures as `status: "errore"` but **throws** `UserError` for the spam refusal
  or «no method»: catch with `userMessage`.
