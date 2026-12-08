# W0-A: i18n core

`defineMessages(name, it, hr)` defines a typed namespace; `plural({one, other})` and its Croatian counterpart mark plural leaves. `tFor(namespace, locale)` supplies typed dot-path translation and `t.plural(key, count, params)`. `ref(namespace, key, params)` and `renderRef(ref, locale)` carry server-local deferred text messages; references cannot cross RSC or JSON boundaries because plural symbols are not serialized. `vmsg` registers custom Zod messages and `localizeZodIssue(issue, locale)` translates them or uses the Zod locale.

`makeFormat(locale)` supplies date, time, when, dateTime, euro, number, bytes, list and dateFnsLocale. Server helpers are `getLocale`, `getUiLocale`, `getT` and `getFormat`; client helpers are `LocaleProvider`, `useLocale`, `useT` and `useFormat`. `localeFromAcceptLanguage` selects supported preferences by quality.

W1 must replace the module-level resolver with a direct request-session import, or ensure registration in every Next module graph. React cache scopes `getLocale` to the request. `isCustomerPath(path)` identifies customer paths, including `/health`. W1 must overwrite `x-crm-path` in the proxy for every request and pass `persist={false}` to `LocaleProvider` on customer paths. Until both integrations land, customer locale isolation is incomplete.

Scanner run: 3,762 findings. Top 20 (counts may change as concurrent work lands):

```text
122 src/domain/settings-validation.ts
76 src/components/tickets/staff/settings-editor.tsx
66 src/domain/mail/validation.ts
65 src/components/job/quote-card.tsx
60 src/domain/tickets/validation.ts
51 src/components/job/signature-dialog.tsx
50 src/components/settings/users-panel.tsx
48 src/app/(app)/domini/[id]/page.tsx
46 src/app/(app)/file/condivisioni/[id]/page.tsx
42 src/components/settings/health-editor.tsx
42 src/components/tickets/staff/format.ts
41 src/components/files/entry-dialogs.tsx
39 src/components/profile/google-calendar-settings.tsx
37 src/components/tickets/staff/side-panel.tsx
36 src/components/settings/rules-editor.tsx
36 src/server/files/shares.ts
35 src/components/settings/categories-editor.tsx
32 src/components/files/transfer-wizard.tsx
32 src/components/tickets/staff/composer.tsx
32 src/components/tickets/staff/ticket-header.tsx
```

A sample of `domain-form-dialog.tsx`, `users-panel.tsx`, and `quote-card.tsx` found operator-facing copy, including partial template fragments that require surrounding context. Geographic data in `src/domain/provinces.ts` produced 105 false positives and is excluded. Fixture tests cover expressions, markers, excluded files and ratchet increases and decreases.

Scanner findings are heuristic: developer-facing object properties, technical capitalized words, and customer material outside the explicit exclusions can be reported. Mark intentional Italian with `i18n: data` or `i18n: customer-facing`; review findings before adding the W1 baseline. The ratchet test is skipped until that baseline exists. The registered Zod message map cannot distinguish identical Italian messages with different references; parameterized registrations stop at 5,000 entries.

New glossary terms: Seleziona → Odaberi; Tutti → Sve; Nessuno → Ništa; Dettagli → Pojedinosti; Filtra → Filtriraj; Reimposta → Vrati na početno.
