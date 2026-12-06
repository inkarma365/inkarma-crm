# Agent F — fix and redesign the public `/health` page (Sonnet 5.5, effort medium)

You are the developer; I am the senior who designed this. The design decisions below are made: build
them as written. Where something is not specified, choose the simplest option that respects the
principles in §2 and write down what you chose in your final report. If something in this brief is
impossible or contradicts the code, stop and say so in the report instead of improvising a
different design.

Repo `/home/t3code/Desktop/projects/inkarma-crm`. In every shell first run
`export PATH=$HOME/.local/node22/bin:$PATH` (system Node 18 does not work). Read `AGENTS.md`, the
«Stato dei server» section at the top of `CHANGELOG.md`, and `docs/stato-server/prompts/E-health.md`
(the original spec: everything it says still holds unless this brief changes it). Then read the
frontend-design guidance you must follow while building:
`/home/t3code/.claude-echo/plugins/marketplaces/claude-plugins-official/plugins/frontend-design/skills/frontend-design/SKILL.md`.

Stack: Next.js 16 App Router, React 19, Drizzle on node:sqlite (sync), Tailwind 4 + shadcn,
vitest, Playwright. UI in Italian, code comments in English. **The repository is public: no real
hostnames, IPs, users or secrets in code, tests, fixtures or docs** — use `example.com` names.
Do not commit, do not push, do not deploy, do not start subagents.

## 0. What is broken (diagnosis already done — do not re-investigate, fix it)

In production `/health` renders with no styling at all: every `className` coming from
`health.module.css` is the string `undefined` (the HTML literally has `class="undefined undefined"`).

Cause: `next.config.ts` → `turbopack.rules["*.css"] = { loaders: ["@tailwindcss/turbopack"], as: "*.css" }`.
The glob `*.css` also matches `health.module.css`, and `as: "*.css"` makes Turbopack treat it as a
plain global stylesheet, so the CSS Module exports nothing. The only other stylesheet in `src` is
`src/app/globals.css` (it `@import`s tailwindcss, tw-animate-css, shadcn/tailwind.css).

Fix:
1. Change the rule key from `"*.css"` to `"globals.css"` (same loaders, same `as`). Add a one-line
   comment saying why: CSS Modules must not go through this rule.
2. Prove both halves work on a **production build** (`npm run build`, then
   `npx next start -p 3100` with a temporary `DATA_DIR`, see §5):
   - `/health` HTML contains no `undefined` in any `class` attribute, and the module classes are
     real hashed names;
   - Tailwind still works everywhere else: `/login` looks exactly as before (take a screenshot
     before your change and after, compare them), and the biggest CSS chunk is still ~165–175 KB.
   If the rule rename breaks Tailwind, revert it and instead convert the page to a plain stylesheet
   scoped under one root class (every selector starts with `.ik-health`), imported by the page. Report which
   way you went.
3. Regression guard (this bug slipped through because no test looked at styles): in
   `tests/e2e/health.spec.ts` add a test that opens `/health` and asserts
   (a) `page.locator('[class*="undefined"]')` has count 0,
   (b) with `colorScheme: "dark"` the page root's computed `background-color` is `rgb(9, 9, 11)`,
   with `colorScheme: "light"` it is `rgb(240, 240, 246)` (use `page.emulateMedia`).

## 1. Subject, audience, job

A public status page of inKarma, a small Italian web agency. It lists the agency's own servers
(two mail servers, a cloud server, a hosting server for client sites — configured at runtime,
up to 20). Readers: the agency's clients (not technical: «la mia posta funziona?») and the agency
staff. **Primary job: answer in two seconds "is everything working, and if not, what and since
when?"** Second job: show the last 24 hours at a glance. Everything else is detail.

The owner asked for the **look of the LeadSpark admin area** (dark by default, zinc surfaces, violet
brand, Geist). That is the visual family. Within it, the page must look designed, not like a pile of
identical cards.

## 2. Design plan

### Colour tokens (scoped to the page root, never on `:root`)

Dark is the default; light follows `prefers-color-scheme: light`. Values come from LeadSpark
`DESIGN_SYSTEM.md` §3.1/§3.2 (`/home/t3code/Desktop/projects/cold-email-platform-main/cold-email-platform-main/`,
read-only).

| Token | Dark | Light | Use |
| --- | --- | --- | --- |
| `--bg` | `#09090b` | `#f0f0f6` | page background (the e2e test checks these two) |
| `--surface` | `#111115` | `#ffffff` | the matrix panel and the servers panel |
| `--surface-2` | `#18181c` | `#f5f5fb` | admin details, hover of a server row |
| `--line` | `rgba(255,255,255,.07)` | `rgba(0,0,0,.07)` | hairlines between rows |
| `--line-2` | `rgba(255,255,255,.12)` | `rgba(0,0,0,.12)` | panel borders |
| `--text` | `#f4f4f6` | `#0d0d14` | body |
| `--text-2` | `#9696a8` | `#525268` | secondary text (**never** use LeadSpark `--text-3` for text: it fails contrast) |
| `--brand` | `#8b5cf6` | `#6d28d9` | focus ring and links only — never a status colour |
| `--ok` / `--ok-bg` | `#34d399` / `rgba(52,211,153,.10)` | `#15803d` / `rgba(21,128,61,.10)` | operativo |
| `--warn` / `--warn-bg` | `#fbbf24` / `rgba(251,191,36,.10)` | `#b45309` / `rgba(180,83,9,.10)` | con problemi |
| `--bad` / `--bad-bg` | `#f87171` / `rgba(248,113,113,.10)` | `#dc2626` / `rgba(220,38,38,.10)` | non raggiungibile |
| `--none` | `#2c2c34` | `#e6e6f0` | nessun dato (timeline cells) |

Set `color-scheme: dark` / `light` on the root accordingly. No gradients, no glow, no shadows
except a single `0 1px 2px rgba(0,0,0,.4)` (light: `.06`) on the two panels.

### Type

One family: Geist, already loaded by the root layout as `var(--font-geist-sans)`. No monospace
except inside the admin-only technical details. Every number (percentages, ms, days, times) uses
`font-variant-numeric: tabular-nums`. No ALL CAPS, no letter-spaced eyebrow labels, no middle dots
(`·`) joining strings, no `→` on links.

| Role | Size / weight / tracking |
| --- | --- |
| Verdict (the hero sentence) | `clamp(1.625rem, 1.2rem + 2vw, 2.25rem)` / 600 / `-0.02em`, line-height 1.15 |
| Section heading (`h2` «Ultime 24 ore», «Server») | `0.9375rem` / 600, `--text-2` |
| Server name (`h3`) | `1.0625rem` / 600 |
| Body | `0.9375rem` / 400, line-height 1.5 |
| Small (host, latency, axis, footer) | `0.8125rem` / 400, `--text-2` |

### Layout

Single centred column, max-width `56rem`, side padding `1rem` (mobile) / `1.5rem` (≥ 640 px),
everything **left-aligned**. Vertical rhythm: sections separated by `2.5rem`.

Desktop:

```
inKarma                                              Aggiornato alle 10:42
Stato dei servizi inKarma  (h1, small, --text-2)

(●) Tutti i servizi funzionano                         ← verdict, the hero
    4 server su 4 operativi.

Ultime 24 ore                                   ← h2
┌──────────────────────────────────────────────────────────────────────┐
│ Posta              ▮▮▮▮▮▮▮▮▮▮▮▮▮▮▮▮▮▮▮▮▮▮▮▮▮▮▮▮▮▮▮▮▮▮▮▮▮▮▮▮▮▮   100%  │
│ Posta 2            ▮▮▮▮▮▮▮▮▮▮▮▮▮▮▮▮▮▮▮▮▮▮▮▮▮▮▮▮▮▮▮▮▮▮▮▮▮▮▮▮▮▮  99,8%  │
│ Cloud              ▮▮▮▮▮▮▮▮▮▮▮▮▮▮▮▮▮▮▮▮▮▮▮▮▮▮▮▮▮▮▮▮▮▮▮▮▮▮▮▮▮▮   100%  │
│                    24 ore fa            12 ore fa              ora    │
└──────────────────────────────────────────────────────────────────────┘

Server                                          ← h2
┌──────────────────────────────────────────────────────────────────────┐
│ Posta                                               (● Operativo)     │
│ mail.example.com                                                       │
│ ✓ Web 216 ms   ✓ SMTP 277 ms   ✓ IMAP 193 ms   ✓ DNS 4 ms             │
│ Disponibilità 7 giorni 100%     Certificato valido ancora 49 giorni    │
│ Nessun incidente negli ultimi 7 giorni.                                │
├──────────────────────────────────────────────────────────────────────┤
│ Cloud ...                                                              │
└──────────────────────────────────────────────────────────────────────┘

Verde operativo, giallo con problemi, rosso non raggiungibile, grigio nessun dato  ← legend with swatches
La pagina si aggiorna da sola ogni minuto.
```

Mobile (360 px, no horizontal scroll at any width ≥ 320 px):

```
inKarma
Aggiornato alle 10:42
Stato dei servizi inKarma

(●) Tutti i servizi
    funzionano
    4 server su 4 operativi.

Ultime 24 ore
┌────────────────────────────┐
│ Posta                 100% │   ← label and uptime on one line
│ ▮▮▮▮▮▮▮▮▮▮▮▮▮▮▮▮▮▮▮▮▮▮▮▮▮▮ │   ← strip on its own full-width line
│ ...                        │
│ 24 ore fa              ora │   ← only two axis labels on mobile
└────────────────────────────┘
Server: rows stack; checks wrap onto as many lines as needed.
```

### Principles (why this is not a template)

1. **The memorable element is the 24-hour matrix**: all servers' timelines stacked in one panel,
   aligned on the same time axis, so a disservice shows up as a vertical stripe across rows. Spend
   the boldness there; everything else is quiet.
2. **One panel per idea, not one card per server.** Two panels (matrix, servers); servers are rows
   divided by hairlines inside the second panel. Radii have hierarchy: panels `12px`, status pills
   `999px`, timeline cells `2px`.
3. **Status is never colour alone**: every coloured dot/cell has text next to it or an accessible
   name; the legend explains the colours.
4. **One motion only**: on first load the matrix cells appear left to right once (CSS animation,
   `opacity 0→1`, `animation-delay: calc(var(--i) * 4ms)`, total under 500 ms). Nothing else moves.
   Under `prefers-reduced-motion: reduce` no animation at all. The auto-refresh must not replay it
   (keys stay stable; do not add keys that change on every refresh).
5. **Words for clients**: short, plain Italian, no jargon on the public part (the admin details may
   be technical).

## 3. Component spec (`src/app/health/page.tsx`, `health.module.css`)

Keep the server data functions (`getPublicHealthCached`, `getAdminDetails`) and `AutoRefresh`.
Rewrite the markup and the CSS module. Split the page into small components in the same file or in
`src/app/health/*.tsx` (server components; only `auto-refresh.tsx` is a client component).

1. **Root**: a `div` with the module root class carrying the tokens, `min-height: 100svh`,
   `background: var(--bg)`, `color: var(--text)`, `font-family: var(--font-geist-sans)`. This is the
   element the e2e colour assertion reads (give it `data-testid="health-root"`).
2. **Header**: left «inKarma» (600, `--text`), right «Aggiornato alle HH:MM» (`--text-2`, from
   `data.lastCheckAt`; «Nessun controllo eseguito» when null). Under it the `h1` «Stato dei servizi
   inKarma» styled as small text (`0.9375rem`, `--text-2`, weight 500). **Keep the h1 text exactly**
   (tests and page title depend on it).
3. **Verdict** (hero): a 12 px status dot with a 4 px ring in the matching `-bg` colour, then the
   sentence in a `<p role="status">`, then the sub-line. Rules (in this order):

   | Situation | Sentence | Sub-line | Dot |
   | --- | --- | --- | --- |
   | no targets configured | «Nessun servizio monitorato» | «Gli amministratori non hanno ancora aggiunto server.» | none |
   | no target has a state, some are stale | «Dati non aggiornati: i controlli sono fermi» | «Ultimo controllo alle HH:MM.» | none |
   | no target has a state yet | «In attesa dei primi controlli» | — | none |
   | some target `down` | «Disservizio in corso» | «N server su M non raggiungibili.» (+ «, K con problemi» if any) | bad |
   | some target `degraded` | «Alcuni servizi hanno problemi» | «K server su M con problemi.» | warn |
   | all known targets `up`, but some target has no state (stale/no data) | «Alcuni servizi non hanno dati recenti» | «U server su M operativi, X senza dati recenti.» | warn |
   | all `up` | «Tutti i servizi funzionano» | «M server su M operativi.» (singular: «1 server su 1 operativo.») | ok |

   The last-but-one row fixes a review finding: today one fresh `up` server plus one stale server
   shows «Tutti i servizi funzionano». Compute these counts on the server side: add to
   `PublicHealth` (in `src/server/health.ts`) `counts: { up: number; degraded: number; down: number; unknown: number }`
   (unknown = state null), and keep `overall` as is for the JSON API. Unit-test the counts.
4. **Matrix** («Ultime 24 ore»): `h2`, then a panel. One row per target in the same order as the
   settings. Row = label (ellipsis on one line, full label in `title`) + strip + uptime 24 h
   (`percent()` as today, right-aligned, tabular). Desktop: CSS grid
   `grid-template-columns: minmax(7rem, 11rem) 1fr 4.5rem`, row height `1.75rem`, gap `0.75rem`;
   below 640 px label+uptime on one line, strip full width below. Strip: `display: grid;
   grid-template-columns: repeat(96, 1fr); gap: 2px` (`1px` below 640 px), cells `height: 1.25rem`,
   radius 2px, colour by state (`--ok`, `--warn`, `--bad`, `--none`). The **last cell** (the bucket
   containing "now") gets `outline: 1px solid var(--text-2); outline-offset: 1px` so the live edge
   is visible. Axis under the last row, aligned with the strip column: «24 ore fa», «12 ore fa»
   (hidden below 640 px), «ora».
   Accessibility (fixes a review finding): the strip keeps `role="img"` with the existing summary
   `aria-label` («Ultime 24 ore di X: …», tests rely on it), each cell keeps `aria-hidden` and a
   `title` tooltip, **and** add a visually hidden `<ul>` right after it listing the runs of
   consecutive non-`up` buckets: «Dalle 09:15 alle 10:00: con problemi», «Dalle … : nessun dato».
   Merge consecutive buckets with the same state; skip `up` runs; if the list would be empty render
   nothing. Put the run-building in a pure function in `src/domain/health.ts` with unit tests
   (empty, all up, one run at the start, one at the end, two different states adjacent).
5. **Servers panel** («Server»): `h2`, one panel, one `<section aria-labelledby>` per target,
   divided by `--line` hairlines, padding `1.25rem`. Inside:
   - first line: `h3` name (`overflow-wrap: anywhere`) and on the right the status pill (dot +
     text, `--x-bg` background, `--x` text colour, `0.8125rem`, 600): «Operativo», «Con problemi»,
     «Non raggiungibile», «Nessun dato», or «Dati non aggiornati» when `stale`;
   - host on its own line (small, `--text-2`, `overflow-wrap: anywhere`), omitted when null;
   - checks as an inline list that wraps (`display: flex; flex-wrap: wrap; gap: .5rem 1.25rem`):
     icon (lucide `Check` in `--ok` / `X` in `--bad`, 14 px, `aria-hidden`), label, then latency
     «216 ms» or «non risponde» in `--text-2`. The label of a failing check also gets a visually
     hidden «non funziona» so it is not colour-only. Long labels wrap (`overflow-wrap: anywhere`,
     `min-width: 0`) — review finding: a long TCP label must not widen the page at 360 px;
   - a line with «Disponibilità 7 giorni 100%» and the certificate: «Certificato valido ancora 49
     giorni», «Certificato in scadenza tra 9 giorni» (in `--warn`, when `< CERT_WARN_DAYS`),
     «Certificato scaduto» (in `--bad`), nothing when null;
   - incidents: keep the `h4`-level heading text «Incidenti degli ultimi 7 giorni» (tests look for
     it; render it as small `--text-2` text, it may be visually de-emphasised but must stay
     visible). Empty: «Nessun incidente.». Otherwise a list, newest first: pill (state) + «Dal 05/12
     10:15 al 05/12 10:45» or «In corso dal …» + duration (`formatMinutes`) in `--text-2`;
   - admin only: the existing `<details>` «Dettagli tecnici (solo amministratori)» on `--surface-2`,
     radius 8px, `pre` with `white-space: pre-wrap; overflow-wrap: anywhere`, monospace allowed
     here. Keep the text format (a test reads «ok SECRET-DETAIL»).
6. **Footer**: the legend as four swatches (10 px squares, radius 2px) each followed by its word —
   «Operativo», «Con problemi», «Non raggiungibile», «Nessun dato» — then «La pagina si aggiorna da
   sola ogni minuto.» Remove the old «Ultimo controllo alle … · si aggiorna…» line, but **the text
   «Ultimo controllo alle HH:MM» must stay on the page** (an e2e test checks
   `/Ultimo controllo alle \d\d:\d\d/`): put it in the header instead of «Aggiornato alle» — i.e.
   the header right side reads «Ultimo controllo alle 10:42».
7. **Focus**: links and `summary` get `outline: 2px solid var(--brand); outline-offset: 2px` on
   `:focus-visible`.

## 4. Other review findings to fix in the same pass (each with a test that fails before the fix)

- **R1 — state seeded from older rounds** (`src/server/health.ts`, `getPublicHealth`): rounds are
  loaded only from the last 7 days, so the consecutive-failure counter restarts at the window start;
  a server failing for more than 7 days shows its first `downAfterFailures - 1` rounds in the window
  as «degraded» instead of «down». Fix: also load the `downAfterFailures - 1` rounds just before the
  window, run `roundStates` over seed + window, then drop the seed rounds before computing uptime,
  timeline and incidents. Unit test: all rounds failing from 8 days ago, `downAfterFailures: 3` →
  the first round inside the window is `down`.
- **R2 — «Prova ora» result shown on edited data** (`src/components/settings/health-editor.tsx`,
  `onProbe`): if the admin edits the server while the probe runs, the old result appears under the
  new values. Fix: remember the serialized target that was probed (`JSON.stringify(parsed.data)`),
  and when the answer arrives compare it with the current draft of that target (read it through a
  ref to the latest draft); if different, discard the result and show
  `toast.info("Il server è cambiato durante la prova: premi di nuovo «Prova ora»")`. Also clear a
  target's shown result as soon as that target is edited. Cover it in the existing e2e test or a
  component-level test if one exists; if neither is practical, explain in the report.
- **Rejected, do not change**: the claim that certificate days are compared after rounding down.
  `Math.floor(x) < 14` is true exactly when `x < 14`, so the comparison is already exact.

## 5. How to look at your work (do this, the design is judged on screenshots)

1. `npm run build`, then run the production server with a throwaway data folder:
   ```bash
   export DATA_DIR=$(mktemp -d) MONITOR_WORKER=off BETTER_AUTH_SECRET=$(openssl rand -base64 32) \
     SECRETS_KEY=$(openssl rand -base64 32) BETTER_AUTH_URL=http://127.0.0.1:3100 PUBLIC_BASE_URL=http://127.0.0.1:3100
   node --disable-warning=ExperimentalWarning scripts/create-user.mjs --email admin@example.test --name Admin --password prova-password-123 --role admin
   ```
   (the script runs the migrations), then seed with a throwaway Node script **outside the repo**
   (`node:sqlite`, `$DATA_DIR/crm.sqlite`): a `setting` row `health` with 4 targets on
   `*.example.com` (labels «Posta», «Posta 2», «Cloud», «Hosting siti con un nome molto lungo per
   provare»), and `health_check` rows every 2 minutes for the last 26 hours. Read `src/db/schema.ts`
   for the column types (`at` uses the `ts` custom type: check how it stores dates). Make one target
   always up, one with a 40-minute degraded period 6 hours ago, one down for the last 20 minutes,
   one with no rows in the last hour (stale). Then `npx next start -p 3100`.
2. With a throwaway Playwright script (outside the repo), take full-page screenshots of `/health`
   at 1280×900 and 360×800, in dark and light (`colorScheme`), plus the empty state (settings with
   no targets). Open every screenshot with the Read tool and critique it against §2 like a senior
   would: alignment of the strips with the axis, wrapping at 360 px (no horizontal scroll:
   assert `document.documentElement.scrollWidth <= innerWidth`), contrast, spacing rhythm, nothing
   unstyled. Fix and re-shoot until it looks finished. Then do the frontend-design skill's last
   step: remove one thing that does not earn its place.
3. Keep the final screenshots in `/tmp/health-shots/` (not in the repo) and list them in the report.

## 6. Done when (all must pass; paste the counts in your report)

- `npx next typegen && npx tsc --noEmit`, `npx eslint .`, `npx vitest run`, `npm run build`.
- E2E desktop: `export PATH=$HOME/.local/node22/bin:$PATH LD_LIBRARY_PATH=$HOME/.local/pw-libs/root/usr/lib/x86_64-linux-gnu && npx playwright test --project=desktop`
  (only desktop runs on this machine; `files.spec.ts` may be flaky under load: rerun it alone if it
  fails and report both runs). The a11y check in `health.spec.ts` (axe, dark and light) must pass.
- `bash scripts/deploy.sh --local` ends with «release/ pronta» (no sources in the release).
- `CHANGELOG.md`: under the «Stato dei server» section add «Correzioni e nuova grafica» describing
  the CSS Module bug and the Turbopack rule (as a trap for the future), the new layout, the verdict
  rules, the review fixes. `src/domain/news.ts`: a new release on top (`n` = highest + 1, date
  2026-12-06), plain Italian for clients/staff: the status page has a new, clearer look and now says
  when some data is not recent. Do not edit earlier releases.
- Final report in English: files changed, which CSS fix you used, design decisions you had to make
  yourself, screenshot paths, test counts, anything you could not do.
