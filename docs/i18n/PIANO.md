# Croato nel CRM — piano di lavoro e progetto (i18n)

Stato: progettato il 2026-12-08 (Opus 5.5, solo progetto). È il **contratto** per gli agenti che lo realizzano.
Esecutori: GPT-6.1 Terra (medium) e Claude Haiku 5.5 (medium). Revisori: Claude Sonnet 5.5.
Brief pronti da inviare in [briefs/](briefs/); glossario e regole di stile in [GLOSSARIO.md](GLOSSARIO.md).

## 1. Obiettivo e perimetro

Ogni account ha una **lingua base** (`it` predefinito, `hr`). Un operatore italiano e uno croato lavorano sullo stesso CRM
e ciascuno riceve **tutto ciò che è destinato a lui** nella propria lingua: interfaccia, errori, avvisi, notifiche push ed
email al team, eventi di calendario, novità, riassunti dell'assistente AI.

Restano **solo in italiano** (sono per i clienti, non per gli operatori): email ai clienti e i loro modelli, pagine pubbliche
`/s/…`, `/firma/…`, `/t/…` (portale ticket), `/preventivo-…`, download delle condivisioni, PDF (scheda progetto, preventivo,
condizioni, ricevute), promemoria dei rinnovi ai clienti, risposte ai ticket. Vedi §7 per le questioni aperte.

Il **testo libero** scritto dalle persone (note, titoli di progetto e appuntamenti, nomi delle regole, knowledge base, skill,
corpo delle email) **non si traduce**: è dato, non interfaccia. Eccezione proposta: i nomi di categorie e servizi (§3.6).

## 2. Cosa c'è oggi (fatti verificati nel codice)

| Tema | Stato attuale |
|---|---|
| Creazione account | **C'è una UI**: Impostazioni › Utenti (`src/components/settings/users-panel.tsx` → `createUserAction` in `src/app/(app)/impostazioni/actions.ts` → `src/server/users.ts` via Better Auth admin `createUser`). Più lo script `scripts/create-user.ts` (usato anche dal setup e2e). |
| Utente | tabella `user` (`src/db/schema.ts` riga ~571), campi extra in `src/lib/auth-core.ts` `user.additionalFields` (`notifyPush`, `notifyEmail`, `icalToken`). Nessun campo lingua. |
| Sessione | `src/lib/session.ts` `getSessionUser()` → `{id,name,email,role}`; nessuna cookie cache di Better Auth. |
| Pagine pre-login | solo `src/app/(auth)/login/page.tsx`; più `~offline`, `error.tsx`, `global-error.tsx`, `forbidden.tsx`. |
| Root layout | `src/app/layout.tsx`: `<html lang="it">`; font Geist con `subsets: ["latin"]` (**mancano č ć đ š ž**: serve `latin-ext`). |
| Validazione | zod 4; `src/lib/zod-it.ts` fa `z.config(z.locales.it())` **globale**. zod ha anche `z.locales.hr`. Messaggi personalizzati scritti in italiano dentro gli schemi (`src/domain/users.ts`, `settings-validation.ts`, …); 8 componenti client usano zod. |
| Errori | `UserError(message)` (≈410 `throw new UserError(...)` in `src/server`), confine unico `userMessage(e, ctx)` in `src/server/errors.ts` (≈100 chiamate). |
| Date/numeri | `src/lib/format.ts` (Intl `it-IT`, Europe/Rome, «alle»); `date-fns` + `it` solo in `src/domain/calendar.ts`; vari `toLocaleString("it-IT")` sparsi. `hr` esiste in `date-fns/locale`; `Intl` hr-HR funziona su Node 22 (plurali one/few/other). |
| Notifiche | `fireNotify(deps, {userIds, title, body, url})` (`src/server/jobs.ts`) → `notify()` (`src/server/notify.ts`): push + email al team con titolo **già composto in italiano** dal chiamante. Chiamanti: `jobs.ts`, `events.ts`, `tasks.ts`, `quote.ts`, `quote-link.ts`, `signature.ts`, `job-edit.ts`, `health.ts`, `uptime.ts`, `files/shares-download.ts`, `mail/sync.ts`. |
| Etichette di dominio | ≈35 mappe `*_LABELS` (stati, ruoli, priorità, categorie posta, ticket, servizi, …) in `src/domain/**`. `status_event` salva chiavi, non testi: la cronologia si traduce bene. |
| Calendario | ICS per utente (`/api/calendar/[token]`, `src/domain/ics.ts`), Google Calendar per utente (`src/domain/google-event.ts`, `src/server/google-calendar/**`): descrizioni con «Progetto:», «Apri nel CRM». |
| Novità | `src/domain/news.ts`, 11 uscite (le pubblicate non si toccano). |
| AI posta | `mail_message.summary` + JSON `triage` (riassunto, punti chiave, motivo) generati **una volta per email** e condivisi; prompt chiede «in italiano». Le note delle bozze AI sono in italiano. |
| PWA | `src/app/manifest.ts` (nome, descrizione, scorciatoie), `src/app/sw.ts` (titolo di ripiego «inKarma»), pagina `~offline`. |
| Next.js | 16.4.6, App Router, `cacheComponents` non attivo, nessun i18n integrato. La guida `node_modules/next/dist/docs/01-app/02-guides/internationalization.md` propone segmento `[lang]` + dizionari: **non adatto** (la lingua è dell'account, non dell'URL; i link nelle notifiche e i bookmark devono restare uguali per tutti). Si usa la sola parte «Localization» (dizionari caricati sul server). |

**Dimensioni (stima onesta).** Conteggio euristico sui sorgenti: ≈3.600 frasi riconosciute; l'euristica perde le
etichette di una parola («Salva», «Annulla») e i testi JSX senza accenti, quindi la stima realistica è
**4.500–6.000 testi per operatori in ≈400 file** (di cui ≈1.000 in Posta, ≈850 messaggi lato server, ≈600 in `src/domain`),
più ≈400 testi per clienti che **non** si toccano. Cataloghi risultanti: ≈10–12 mila righe (it + hr). Il modulo Assistenza
(`/assistenza`) è ancora in costruzione: va aggiunto quando esiste.

## 3. Progetto tecnico

### 3.1 Lingua per utente

- **Schema**: `user.locale text NOT NULL DEFAULT 'it'` (valori `it` | `hr`), migrazione `drizzle-kit generate` nominata
  `i18n_locale`. Gli account esistenti restano italiani.
- **Better Auth**: `additionalFields.locale = { type: "string", defaultValue: "it", input: false }` → arriva in
  `session.user`; `input: false` impedisce di impostarla dalle API generiche, si cambia solo dalle nostre azioni validate.
- **Sessione**: `SessionUser` ottiene `locale: Locale`.
- **Creazione**: Impostazioni › Utenti → campo «Lingua» (Italiano / Hrvatski, nomi sempre nella lingua stessa) nel modulo
  «Aggiungi utente»; `createUser` passa `data: { locale }` (verificare che l'admin `createUser` di Better Auth accetti i
  campi extra; in alternativa `update` subito dopo). Nell'elenco utenti l'amministratore vede la lingua e può cambiarla.
  `scripts/create-user.ts --locale it|hr` (predefinito `it`).
- **Cambio successivo**: Profilo › «Lingua» (ognuno per sé). Azione `updateLocaleAction` → aggiorna `user.locale`, scrive il
  cookie `crm_locale`, `revalidatePath("/", "layout")`.
- **Pre-login e pagine senza sessione** (`/login`, `~offline`, errori globali): lingua = cookie `crm_locale` (scritto anche da
  `LocaleProvider` quando differisce, così resta l'ultima lingua usata su quel dispositivo) → altrimenti `Accept-Language`
  (`hr*` → `hr`) → `it`. Il login non rivela nulla sull'account.
- **Pagine per clienti**: restano in italiano a prescindere dal cookie; `getUiLocale()` restituisce `it` quando il percorso
  (header `x-crm-path` del proxy) è pubblico (`isPublicPath`), così anche `<html lang>` è giusto.

### 3.2 Meccanismo: catalogo tipizzato nostro (nessuna libreria)

Raccomandazione: **catalogo TypeScript proprio**, niente `next-intl`/`i18next`. Motivi: due lingue, nessun routing per
lingua, il progetto evita dipendenze nuove, i worker in background non hanno contesto di richiesta (le librerie ruotano
attorno alla richiesta), e un catalogo TS dà il controllo delle chiavi mancanti **al compilatore**. Plurali e formati con
`Intl` nativo.

Modulo `src/i18n/` (creato in onda 0, solo file nuovi):

```
src/i18n/locales.ts    LOCALES=["it","hr"], Locale, DEFAULT_LOCALE="it", isLocale, INTL_TAG {it:"it-IT",hr:"hr-HR"},
                       LOCALE_NAMES {it:"Italiano",hr:"Hrvatski"}, LOCALE_COOKIE="crm_locale", localeFromAcceptLanguage()
src/i18n/define.ts     plural({one,other}) → Plural; defineMessages(name, it, hr) → Namespace
                       (hr tipizzato Translation<typeof it>: chiavi identiche, i plurali it {one,other} diventano hr {one,few,other})
src/i18n/translate.ts  tFor(ns, locale) → t(key, params?) con chiavi a percorso puntato tipizzate; t.plural(key, n, params?)
                       (Intl.PluralRules; {count} sempre disponibile); interpolazione {nome}; parametro mancante → resta "{nome}"
src/i18n/format.ts     makeFormat(locale): date, time, when ("… alle …" / "… u …"), dateTime, euro, number, bytes, list,
                       dateFnsLocale — fuso sempre Europe/Rome
src/i18n/server.ts     server-only: getLocale() (cache() per richiesta: utente → cookie → Accept-Language → it),
                       getUiLocale() (it sui percorsi pubblici), getT(ns), getFormat()
src/i18n/client.tsx    "use client": LocaleProvider, useLocale(), useT(ns), useFormat()
src/i18n/zod.ts        vmsg(ns, key, params?) → stringa italiana registrata; localizeZodIssue(issue, locale)
src/i18n/ref.ts        MessageRef {ns,key,params}, renderRef(ref, locale)
src/i18n/news-hr.ts    traduzioni croate delle Novità, per numero di uscita
src/i18n/messages/<namespace>.ts   un file per namespace con `it` e `hr` affiancati
```

Forma di un namespace (italiano = sorgente, testo **identico carattere per carattere** a quello di oggi):

```ts
import { defineMessages, plural } from "@/i18n/define";
const it = {
  title: "Utenti",
  add: "Aggiungi utente",
  count: plural({ one: "{count} utente", other: "{count} utenti" }),
  toast: { roleChanged: "{name} ora è {role}" },
} as const;
export default defineMessages("settings-users", it, {
  title: "Korisnici",
  add: "Dodaj korisnika",
  count: plural({ one: "{count} korisnik", few: "{count} korisnika", other: "{count} korisnika" }),
  toast: { roleChanged: "{name} je sada {role}" },
});
```

Uso:

| Dove | Come |
|---|---|
| Server component, `generateMetadata` | `const t = await getT(usersMsgs)` |
| Client component | `const t = useT(usersMsgs)` (la lingua arriva da `LocaleProvider` nel root layout; il client scarica solo i namespace che importa) |
| Server action / route handler | `getT(...)` (c'è la sessione); errori: `userMessage(e, ctx, await getLocale())` |
| Codice condiviso con i worker (`src/server/**`) | **mai** leggere la richiesta: riceve `locale` come argomento o restituisce chiavi/`MessageRef` |
| Worker in background (notifiche, sincronizzazione, smistamento, promemoria, Google Calendar) | lingua **del destinatario** da `user.locale`; `tFor(ns, locale)` |
| Errori di dominio | `throw userError(ns, key, params)` → `UserError` con `message` italiano (log e test invariati) **e** `ref`; `userMessage(e, ctx, locale)` usa `ref` se c'è |
| zod | resta `z.config(z.locales.it())` globale (log, test). I messaggi personalizzati diventano `vmsg(ns, key)` (restituisce l'italiano e lo registra). Al confine: messaggio registrato → si traduce; altrimenti per `hr` si rigenera con `z.locales.hr().localeError(issue)` |
| Etichette di dominio (`STATUS_LABELS` & c.) | restano in `src/domain` come sorgente italiana (le usano email e pagine clienti); il namespace `labels` le **importa** come `it` e aggiunge `hr`. La UI per operatori usa `t("status.<key>")`, non più le mappe |
| Notifiche | `NotifyPayload.text: (locale) => {title, body}` al posto di `title/body` fissi; `notify()` raggruppa i destinatari per `user.locale`. Mai parametri già tradotti (passare chiavi di stato, non etichette) |
| Date e numeri | `makeFormat(locale)`; `src/lib/format.ts` resta compatibile (`locale` opzionale, predefinito `it`); `date-fns` riceve `dateFnsLocale` |
| `<html lang>` | dal root layout con `getUiLocale()` |
| Manifest PWA | `manifest.ts` legge il cookie (`name`, `description`, `shortcuts`); `sw.ts` invariato (i testi push arrivano già tradotti); `~offline` sceglie i testi lato client dal cookie |

Plurali: italiano `one/other`, croato `one/few/other` (1, 21 → one; 2–4, 22–24 → few; 5–20, 25 → other; decimali → other).
Mai concatenare frasi o costruire plurali a mano (`${n} progett${n===1?"o":"i"}`): sempre `t.plural`.

### 3.3 Inventario: tutto ciò che arriva a un operatore

| # | Superficie | Dove | Lingua | Chi |
|---|---|---|---|---|
| 1 | UI dell'app (pagine, dialoghi, menu, barra in basso, ricerca ⌘K, tabelle, filtri, stati vuoti, tooltip, `aria-label`, `alt`, `title` delle pagine) | `src/app/(app)/**`, `src/components/**` (esclusi `public`, `signature`) | utente | U1–U9 |
| 2 | Login, errori, `forbidden`, `~offline`, manifest | `src/app/(auth)`, `src/app/*.tsx`, `~offline`, `manifest.ts` | cookie/Accept-Language | U1 |
| 3 | Toast e risultati delle azioni | `toast.*` nei client, `actions.ts` | utente | area |
| 4 | Errori dal server (`UserError`, zod, `{error}` JSON delle route `/api`) | `src/server/**`, `src/domain/**`, `src/app/api/**` | utente della richiesta | S2, S3 (+ area per le route) |
| 5 | Notifiche push e email al team (assegnazioni, nuovo progetto, appuntamenti, attività, preventivo accettato/rifiutato/aperto, firma, file scaricati, server giù/su, certificati, «Posta ferma») | chiamanti di `fireNotify`, `src/server/email/**` parte team | **destinatario** | S1 |
| 6 | Promemoria/attività assegnate | `src/server/tasks.ts` | destinatario | S1 |
| 7 | Calendario: ICS, Google Calendar (descrizione, «Apri nel CRM») | `src/domain/ics.ts`, `google-event.ts`, `src/server/google-calendar/**`, `api/calendar` | proprietario del feed/collegamento | S1 |
| 8 | Novità (finestra e `/novita`) | `src/domain/news.ts` + `src/i18n/news-hr.ts` | utente | W0-B (testi), U1 (UI) |
| 9 | Etichette da costanti di dominio | `src/domain/**` `*_LABELS` | utente | W0-B (catalogo), aree (uso) |
| 10 | Dati iniziali nel DB: categorie e servizi | `project_category`, `project_service` | `labelHr` opzionale (§3.6) | W1 + U5 |
| 11 | Testi generati dal codice e salvati (motivo dello smistamento da regola/euristica, errori di sincronizzazione, `ai_run.error`, `health_check.detail`, `ticket_mail_link.reason`) | `src/server/mail/**`, `ai/**`, `health.ts`, `tickets/**` | v1: chiave quando è facile (motivi dello smistamento), altrimenti italiano (diagnostica tecnica, §7) | S3, S2 |
| 12 | AI per operatori: riassunto, punti chiave, motivo dello smistamento, note delle bozze | `src/server/ai/**`, `prompts/**` | condiviso: generato in `it` **e** in `hr` quando qualcuno con accesso alla casella è `hr` (§3.5) | S3 |
| 13 | Ricerca globale, etichette nei risultati | `src/server/search.ts`, `api/search` | utente | S2 |
| 14 | Stato server (pagina interna) | `impostazioni/stato-server`, `components/settings/health-editor.tsx` | utente | U5 |
| 15 | Anteprime email in Impostazioni › Messaggi | `components/settings/messages-editor.tsx`, `server/email/catalog.ts` | **cornice** nella lingua dell'utente, **contenuto** in italiano (è ciò che riceve il cliente) | U5, S1 |

**Resta in italiano (clienti)**: `src/app/s/**`, `src/app/firma/**`, `src/app/t/**`, `src/app/preventivo/**`,
`src/components/public/**`, `src/components/signature/**`, `src/pdf/**`, `src/server/email/content.ts` (parti cliente),
`src/domain/default-templates.ts`, `default-conditions.ts`, `src/server/renewal-reminders.ts` (email ai clienti),
`src/server/receipt-email.ts`, risposte e portale dei ticket, i prompt dell'AI (`src/server/ai/prompts/**`: istruzioni al
modello, non interfaccia — tranne la lingua richiesta in uscita, §3.5), le bozze AI rivolte al cliente (lingua dell'email).

### 3.4 Errori e validazione al confine

`userMessage(e, ctx, locale = "it")`: `UserError` con `ref` → `renderRef(ref, locale)`; `UserError` senza `ref` → testo
così com'è (italiano, da migrare); `ZodError` → `localizeZodIssue(issues[0], locale)`; altro → generico tradotto.
Nei client che validano con zod si usa `localizeZodIssue(issue, useLocale())`.

### 3.5 AI condivisa tra operatori di lingue diverse

Il JSON `triage` (colonna esistente, nessuna migrazione) ottiene `i18n?: { hr?: { summary, keyPoints, reason } }`; lo
schema JSON chiesto al modello aggiunge `summaryHr`, `keyPointsHr`, `reasonHr` **solo se** almeno un utente attivo con accesso
alla casella (`mail_account_access` + amministratori) ha `locale = hr`. Costo: stessa chiamata, ≈+30% token in uscita.
La UI mostra la versione della lingua di chi guarda, altrimenti l'italiano. `mail_message.summary` resta italiano (ricerca).
Motivi prodotti da regole/euristiche: salvati come chiave (`reasonRef`) e tradotti in lettura. Note delle bozze AI: stesso
schema (`notes` + `notesHr`). Le bozze (testo al cliente) restano nella lingua dell'email. Le email già smistate non si
rigenerano (mostrano l'italiano).

### 3.6 Categorie e servizi (dati nel DB)

Sono etichette dell'interfaccia ma modificabili. Proposta: colonna opzionale `label_hr` su `project_category` e
`project_service` (stessa migrazione di `user.locale`), campo «Nome in croato» in Impostazioni › Categorie, valori iniziali
per le 4 categorie e i servizi seminati (Siti web → Web stranice, Marketing → Marketing, AI → AI, Automazione →
Automatizacija); visualizzazione `labelHr ?? label`. Le chiavi (slug) non cambiano.

## 4. Verifica

1. **Tipi**: `defineMessages` rifiuta un `hr` con chiavi mancanti o in più (`npx tsc --noEmit`).
2. **Test dei cataloghi** `tests/unit/i18n-catalog.test.ts` (scopre `src/i18n/messages/*.ts` da solo): stesse chiavi,
   stessi segnaposto `{x}`, plurali hr completi, nessuna stringa vuota, nessun valore `hr` uguale all'italiano salvo
   lista di eccezioni (`Email`, `OK`, `PDF`, `inKarma`, `Marketing`, …), nessuna parola italiana tipica nel croato
   (` il `, ` della `, `progetto`, `cliente`, …).
3. **Testi italiani rimasti a mano**: `scripts/i18n-scan.ts` (API del compilatore TypeScript, già in devDependencies):
   testi JSX, attributi `title/placeholder/aria-label/alt/label/description`, argomenti di `toast.*`, `new UserError("…")`,
   messaggi zod letterali, proprietà `label/title/message/error/description` con frasi. Esclude i percorsi clienti di §3.3,
   test, prompt, `console.*`, `className`. Modalità **cricchetto**: `docs/i18n/scan-baseline.json` (conteggio per file),
   il test `tests/unit/i18n-scan.test.ts` fallisce se un file **aumenta** o compare un file nuovo con testi a mano. Alla fine
   la baseline contiene solo eccezioni motivate.
4. **Novità**: `tests/unit/i18n-news.test.ts`: ogni uscita ha la traduzione con lo stesso numero di voci (fino all'onda 3
   controlla solo n ≤ 11, per non rompere i test degli altri thread).
5. **Nessuna regressione**: l'italiano resta identico, quindi gli unitari e gli e2e esistenti (≈1.000 asserzioni su testi
   italiani in 26 spec) devono passare **senza modifiche**. Modificare un'asserzione esistente è un campanello d'allarme per
   la revisione.
6. **E2E croato** nuovo `tests/e2e/i18n.spec.ts`: utente `hr` creato dal setup, login, menu e Oggi in croato, cambio lingua dal
   profilo, creazione utente con lingua, notifica a un utente hr in croato (outbox), Posta con riassunto hr (trasporti finti),
   pagina cliente `/s/…` aperta da un utente hr resta italiana.
7. **Font**: Geist con `latin-ext`; controllo visivo di č ć đ š ž.

## 5. Concorrenza con gli altri thread (vincolo principale)

In questo momento ≈270 percorsi non committati (Posta, Assistenza, Progetti unificati, Preventivo/logo, Link/servizi/
registro email, API esterna). Un worktree separato partirebbe dall'ultimo commit e li perderebbe; modificare i loro file ora
creerebbe conflitti con lavoro in corso.

| Fase | Quando | Dove | Cosa | Perché è sicura |
|---|---|---|---|---|
| **Onda 0** | **subito** | checkout condiviso, **solo file nuovi**, nessun commit | `src/i18n/**`, `scripts/i18n-scan.ts`, `tests/unit/i18n-*.test.ts` (solo su file nuovi), `src/i18n/news-hr.ts` (uscite 1–11, congelate), namespace `labels` (importa i tipi di dominio, non li modifica) | nessun file esistente toccato; i test nuovi non dipendono dal lavoro altrui |
| **Cancello G1** | quando gli altri thread hanno finito | — | (a) il coordinatore verifica con l'elenco dei thread che i lavori elencati sopra sono chiusi; (b) `git status --porcelain -- src tests drizzle scripts` mostra solo i file dell'onda 0; (c) `tsc`, `vitest run` verdi; poi commit **limitato ai percorsi** `src/i18n scripts/i18n-scan.ts tests/unit/i18n-* docs/i18n` e tag `i18n-base` | da qui il codice è stabile e committato |
| **Onda 1** | dopo G1 | un worktree da `i18n-base` | cablaggio (schema, migrazione, auth, sessione, layout, errori, formati, utenti/profilo, notifiche compatibili, cricchetto attivo) | un solo agente tocca i file condivisi |
| **Onda 2** | dopo R1 | un worktree **per agente** dalla punta dell'onda 1 | estrazione + traduzione per aree, proprietà dei file disgiunta | nessun file in comune, nessun file condiviso da registrare (niente indice dei namespace) |
| **Onda 3** | dopo R2 | checkout principale, **breve congelamento** degli altri thread | fusione in ordine, rimozione della compatibilità, baseline a zero, e2e, CHANGELOG, novità | unico momento in cui serve il checkout libero |

**Cataloghi che invecchiano** (nuovi testi italiani che arrivano nel frattempo):
1. dall'onda 1 il test a cricchetto fallisce se qualcuno aggiunge testi a mano: lo vede chiunque esegua `npm test`;
2. regola in AGENTS.md (§8) da aggiungere al momento dell'onda 1;
3. all'onda 3, dopo la fusione con il lavoro arrivato su `main` dopo `i18n-base`, si lancia `scripts/i18n-scan.ts`: ciò che
   resta va a un worker «spazzino» (brief W3-sweep);
4. le Novità nuove senza traduzione fanno fallire `i18n-news.test.ts` (attivato all'onda 3).

Durante l'onda 2 i worker **non** scrivono CHANGELOG né `news.ts` (conflitti sicuri): lasciano un resoconto in
`docs/i18n/reports/<id>.md`; l'onda 3 consolida.

## 6. Piano di lavoro e assegnazioni

| Id | Onda | Modello | Proprietà (file) | Testi stimati | Brief |
|---|---|---|---|---|---|
| W0-A | 0 | Terra medium | `src/i18n/*.ts(x)` (non `messages/`, non `news-hr.ts`), `scripts/i18n-scan.ts`, `tests/unit/i18n-core.test.ts`, `i18n-catalog.test.ts`, `i18n-scan.test.ts` (disattivato), `src/i18n/messages/common.ts` | ≈80 | [W0-A](briefs/W0-A-core.md) |
| W0-B | 0 (news subito; labels dopo W0-A) | Haiku medium | `src/i18n/news-hr.ts`, `src/i18n/messages/labels.ts`, `tests/unit/i18n-news.test.ts` | ≈11 uscite + ≈250 etichette | [W0-B](briefs/W0-B-labels-news.md) |
| R0 | 0 | Sonnet | revisione onda 0 | — | [R0](briefs/R0-core.md) |
| W1 | 1 | Terra medium | file condivisi (vedi brief) | ≈60 | [W1](briefs/W1-wiring.md) |
| R1 | 1 | Sonnet | revisione onda 1 | — | [R1](briefs/R1-wiring.md) |
| U1 | 2 | Haiku | shell, Oggi, Novità, PWA, profilo, login, errori, todo, `components/ui` | ≈300 | [U1](briefs/W2-U1-shell.md) |
| U2 | 2 | Haiku | progetti/job | ≈400 | [U2](briefs/W2-U2-jobs.md) |
| U3 | 2 | Haiku | clienti, nuovo progetto (intake), indirizzi | ≈250 | [U3](briefs/W2-U3-customers.md) |
| U4 | 2 | Haiku | calendario, servizi, domini, rinnovi | ≈350 | [U4](briefs/W2-U4-calendar.md) |
| U5 | 2 | Terra | Impostazioni (tutte) | ≈450 | [U5](briefs/W2-U5-settings.md) |
| U6 | 2 | Terra | Posta: lettura e scrittura | ≈550 | [U6](briefs/W2-U6-mail-client.md) |
| U7 | 2 | Terra | Posta: impostazioni e iscrizioni | ≈500 | [U7](briefs/W2-U7-mail-settings.md) |
| U8 | 2 | Haiku | File e condivisioni | ≈350 | [U8](briefs/W2-U8-files.md) |
| S1 | 2 | Terra | notifiche, email al team, calendario/ICS/Google, avvisi stato server | ≈200 | [S1](briefs/W2-S1-notify.md) |
| S2 | 2 | Haiku | messaggi del server fuori da Posta/AI/Ticket + `src/domain` + `src/lib` + route `/api` non di posta | ≈700 | [S2](briefs/W2-S2-server.md) |
| S3 | 2 | Terra | server e dominio di Posta, AI, Ticket + `/api/posta` + AI bilingue | ≈450 | [S3](briefs/W2-S3-mail-server.md) |
| U9 | 2 (se `/assistenza` esiste a G1) | Haiku | scrivania Assistenza | ≈300 | [U9](briefs/W2-U9-tickets.md) |
| R2-code / R2-hr / R2-cov | 2 | Sonnet ×3 | revisione codice, lingua croata, copertura | — | [R2](briefs/R2-reviews.md) |
| W3 | 3 | Terra | integrazione e chiusura | — | [W3](briefs/W3-integration.md) |
| W3-sweep | 3 (se serve) | Haiku | testi rimasti dopo la fusione | — | [W3-sweep](briefs/W3-sweep.md) |
| R3 | 3 | Sonnet | revisione finale | — | [R3](briefs/R3-final.md) |

Totale: onda 0 = 2 worker + 1 revisore; onda 1 = 1 + 1; onda 2 = 11–12 worker + 3 revisori; onda 3 = 1–2 + 1.
Criterio di scelta: **Terra** dove c'è da cambiare firme e flussi (cablaggio, notifiche, Posta, AI bilingue, editor delle
Impostazioni); **Haiku** dove il lavoro è estrazione meccanica e traduzione in aree ben delimitate.

Ordine di fusione in onda 3: W1 è già la base → S2, S3, S1 (server) → U1…U9 (UI). Le aree sono disgiunte; un conflitto è un
errore di proprietà da segnalare, non da risolvere a intuito.

### 6.1 Istruzioni per il coordinatore

1. **Ora**: lancia W0-A e W0-B in parallelo nel checkout condiviso (niente worktree: W0-B importa costanti di dominio non
   ancora committate). Messaggio a ciascuno: «Il tuo brief è `docs/i18n/briefs/<file>.md`: leggilo ed eseguilo.» (i brief sono
   autosufficienti). Quando finiscono: R0. Correzioni di R0 → di nuovo al worker che ha scritto il file.
2. **G1** (§5). Il commit limitato ai percorsi porta con sé anche `docs/i18n/`, così i worktree vedono i brief.
3. W1 in un worktree da `i18n-base` → R1 → correzioni.
4. Onda 2: un worktree per worker dalla punta di `i18n/w1`, tutti in parallelo (U9 solo se `/assistenza` esiste). Gli e2e
   usano una porta fissa: i worker li lanciano una sola volta alla fine e uno alla volta (regola nel brief comune).
5. R2-code, R2-hr, R2-cov in parallelo → correzioni rimandate ai worker (nuovo task con brief + rilievi) o lasciate a W3 se piccole.
6. Congelamento breve degli altri thread → W3 (+ W3-sweep) → R3 → deploy secondo `docs/deploy.md`.

## 7. Questioni aperte (con la scelta predefinita proposta)

1. **Clienti croati**: email, pagine e PDF per clienti restano in italiano. Se l'agenzia ha clienti in Croazia servirà una
   lingua **per cliente** (`customer.locale`, modelli email doppi): progetto a parte. *Predefinito: fuori perimetro.*
2. **Registro (tu/Lei)**: l'italiano del CRM dà del tu. *Predefinito: croato informale (ti), pulsanti all'imperativo
   2ª persona singolare («Spremi», «Pošalji»).* Se il collega preferisce il «Vi» formale è un cambio di sola traduzione.
3. **Diagnostica tecnica salvata** (dettagli dello stato server, errori di sincronizzazione della casella, errori AI):
   *Predefinito: resta in italiano nella v1* (la vede soprattutto l'amministratore).
4. **Riassunti AI doppi**: *Predefinito: sì, solo per le caselle accessibili a un utente croato* (≈+30% token in uscita).
   Alternativa più economica: traduzione su richiesta con un pulsante.
5. **Categorie e servizi**: *Predefinito: colonna `label_hr` opzionale* (§3.6).
6. **Il collega è amministratore?** Se sì, anche Impostazioni, Stato server e Posta › Impostazioni devono essere tradotti
   (lo sono nel piano); se no, si potrebbe rimandare U5/U7 e risparmiare ≈1.000 testi. *Predefinito: tradurre tutto.*
7. **Modelli email in Impostazioni › Messaggi**: l'editor è tradotto, i testi dei modelli no (vanno ai clienti).
8. **Lingua predefinita del sistema** per notifiche senza destinatario utente (es. log): `it`.

## 8. Regola proposta per AGENTS.md (da aggiungere all'onda 1, non prima)

```md
## Testi dell'interfaccia: italiano e croato (obbligatorio)

- Nessun testo per gli operatori scritto a mano nel codice: va in un catalogo `src/i18n/messages/<area>.ts` con italiano e
  croato e si usa con `getT` (server) o `useT` (client). Croato secondo `docs/i18n/GLOSSARIO.md`; i plurali con `plural()`.
- Notifiche, email al team, promemoria, eventi di calendario e testi dell'AI per gli operatori si compongono nella lingua di
  chi li riceve (`user.locale`), mai in quella di chi compie l'azione; nel codice dei worker la lingua è un parametro.
- Restano solo in italiano le cose per i clienti: email ai clienti, `/s`, `/firma`, `/t`, `/preventivo`, PDF.
- Ogni novità in `src/domain/news.ts` ha la traduzione in `src/i18n/news-hr.ts`.
- `npm test` include il controllo dei cataloghi e `i18n-scan`: non deve trovare testi nuovi scritti a mano.
```
