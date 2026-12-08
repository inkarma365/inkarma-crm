# W0-B — Croatian "Novità" and the domain-labels catalog

**Model:** Claude Haiku 5.5, medium effort. **Wave 0.** Part 1 starts immediately; part 2 starts when
`src/i18n/define.ts` and `src/i18n/translate.ts` exist (W0-A writes them; if they are missing, do part 1 and wait/retry).
Works in the **shared checkout** `/home/t3code/Desktop/projects/inkarma-crm`; other agents are editing other files there.

## Context

We are adding Croatian (`hr`) to an Italian-only CRM so a Croatian colleague can use it. Read first:
`docs/i18n/GLOSSARIO.md` (mandatory terminology and style: informal "ti", no gendered forms for the user, three plural
forms, „…“ quotes), `docs/i18n/PIANO.md` §3.2 (catalog format). Use Node from `~/.local/node22/bin`.

## Hard rules

- **Create new files only**; never modify existing files (in particular never touch `src/domain/news.ts` or any
  `src/domain/**` file). Do not commit or stage anything.
- Italian stays the source: never retype Italian labels by hand — import them from the domain modules.

## Files you own (create)

`src/i18n/news-hr.ts`, `src/i18n/messages/labels.ts`, `tests/unit/i18n-news.test.ts`, `docs/i18n/reports/W0-B.md`.

## Part 1 — Novità (`src/i18n/news-hr.ts`)

`src/domain/news.ts` exports `NEWS` (releases with `n`, `title`, `items[{title,text,adminOnly?}]`). Releases 1–11 are
published and frozen. Create:

```ts
import type { NewsRelease } from "@/domain/news";
export type NewsTranslation = { title: string; items: { title: string; text: string }[] };
/** Croatian text of each release, by release number `n`; items in the same order as `NEWS`. */
export const NEWS_HR: Readonly<Record<number, NewsTranslation>> = { 11: {...}, 10: {...}, ... };
```

Translate every release present in `NEWS` with `n <= 11`, all items, same order. Audience: a non-developer colleague; keep
the plain, friendly tone; follow the glossary (Pošta, Skice, Za odobrenje, Projekti, Ponuda…). UI element names quoted in
the Italian text («Approva e invia») must be quoted with the **Croatian UI wording from the glossary** („Odobri i pošalji“),
because the colleague will see Croatian buttons.

`tests/unit/i18n-news.test.ts`: for every release in `NEWS` with `n <= 11`: `NEWS_HR[n]` exists, same number of items, no
empty strings; no keys in `NEWS_HR` that are not in `NEWS`. (W3 later removes the `n <= 11` limit — leave a comment.)

## Part 2 — domain labels (`src/i18n/messages/labels.ts`)

One namespace `labels` built with `defineMessages("labels", it, hr)` where every Italian group is **imported** from the
domain constant (spread into the `it` object) and the hr side is written by you, e.g.:

```ts
import { STATUS_LABELS } from "@/domain/status";
const it = { status: { ...STATUS_LABELS }, role: { ...ROLE_LABELS }, /* … */ } as const;
```

If spreading loses literal types so `Translation<T>` can't enforce keys, use `satisfies Record<Status, string>` on the hr
side as well. Cover every exported `*_LABELS` / `*_LABEL` map that an **operator** sees (find them with
`grep -rnE "export const [A-Z_]*LABELS?" src/domain src/components src/server src/lib`): status, roles, priorities,
mail (categories, priorities, draft kinds/statuses/tones, special-use folders, security, subscription statuses,
unsubscribe methods, spam actions, skill modes, auto-draft, AI run kinds, notify levels, colors), tickets (status,
category, priority, sentiment — **not** the `*_CUSTOMER` variants: customer-facing), services (kinds, periods,
billing), events kinds, share statuses, storage, company labels, copies. Also `SUGGESTED_ACTIONS` values from
`src/domain/mail/types.ts` (array, not a map: write the Italian labels as they appear in the UI — grep
`src/components/mail` for where they are rendered — and ask in the report if unsure). Some of these files are new and
still being edited by other agents: import only; if an import does not exist yet, skip that group and list it in the report.

Do **not** change any call site. Do not include customer-facing maps (`PROJECT_PHASES`, `*_CUSTOMER`).

## Acceptance

```bash
export PATH=$HOME/.local/node22/bin:$PATH
npx vitest run tests/unit/i18n-news.test.ts tests/unit/i18n-catalog.test.ts
npx tsc --noEmit -p . 2>&1 | grep -E '^(src/i18n/(news-hr|messages/labels)|tests/unit/i18n-news)' ; test $? -eq 1
npx eslint src/i18n/news-hr.ts src/i18n/messages/labels.ts tests/unit/i18n-news.test.ts
git status --porcelain | grep -v '^??' | grep -E 'src/i18n|tests/unit/i18n' ; test $? -eq 1
```

## Report

`docs/i18n/reports/W0-B.md` (English): groups covered, groups skipped and why, terms you had to invent («Termini nuovi»),
doubtful translations.
