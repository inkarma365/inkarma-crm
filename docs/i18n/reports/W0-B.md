# W0-B report — Croatian "Novosti" and the `labels` namespace

## Files

- `src/i18n/news-hr.ts` — `NEWS_HR`, Croatian text of releases 1–11 (same item order as `NEWS`; `adminOnly` stays in `NEWS`). New: `localizedNews(role, locale, releases?, translations?)` (F12).
- `src/i18n/messages/labels.ts` — namespace `labels`, `defineMessages("labels", it, hr)`. The Italian side spreads the domain maps; the Croatian side is written here.
- `tests/unit/i18n-news.test.ts` — per-release checks for `n <= 11` (the W3 limit), plus the `localizedNews` tests.
- `docs/i18n/GLOSSARIO.md` — only new entries and a «Decisioni W0-B» block.
- This report.

Nothing was staged or committed. `CHANGELOG.md` was not touched (not in this worker's file list; see "Open points").

## Review fixes applied (R0, section «Croatian (W0-B)»)

**news-hr.ts**
- Gendered forms (rule 3): «ostavio/la napola» → «napola napisani e-mailovi»; «želiš biti obaviješten» → «želiš dobiti obavijest»; «ranije dodao poveznicu» → «već dodana poveznica».
- Glossary terms: Newsletter → Bilteni (title and body); «dolaznu» → «pristiglu» poštu; «Pošta ›» → «Pošti ›» (locative); «Odspoji» and «Sinkroniziraj» untouched.
- Clitic order: «se ne računaju» → «ne računaju se»; «se ne mijenjaju» → «ne mijenjaju se»; «šaljemo» → «šalju se» in the reminders text.
- Carica → Prenesi: «učitaš»/«učitati» → «prenosiš»/«prenijeti» (3 places). `Učitaj` is not used anywhere.
- Scheda progetto → «projektnim listovima»; `kod`/`Novi kodovi` → «šifra»/«Nove šifre» (Codice → Šifra); «Stari link» → «Stara poveznica» (and «Stare poveznice i knjižne oznake»).
- Agreement: «koje određuje» → «koje određuju»; «treba je» → «treba ga» (Google Calendar, masculine); «Ako ga obrišeš» → «izbrišeš».
- Mail/ticket wording: «mrežni priključci e-pošte» → «portovi e-pošte», «kojim dokazima» → «kojim provjerama»; «probu» → «testnu poruku» (also in the reminder text); «obrisati» → «izbrisati».
- Titles: «Predmeti postaju projekti» → «Poslovi postaju projekti» (pratiche → Poslovi); «Obnovljene e-mail poruke» → «Novi izgled e-mailova» (2 places); n=4 title → «Projekti i novi izgled e-mailova»; n=6 «Nov izgled» → «Novi izgled» (the short form «nov» before a masculine noun is not standard).
- Quoted UI names checked against the final labels: none changed.
- Offerte: «predračune» removed. The Italian sentence lists «preventivi, contratti, offerte e fatture»; both preventivo and offerta are «Ponuda», so the Croatian lists «ponude, ugovore i račune» once.

**labels.ts**
- `inoltro`: «Prosljeđivanje». `generazione`: «Piše se». `cordiale`: «Srdačno». `su_richiesta`: «Prema potrebi». `prova`: «Test».
- Subscription, feminine (pretplata): «Odjavljena», «Blokirana», «Zadržana», «Nije uspjela».
- Ticket priority aligned to the mail form (neuter): «Nisko / Uobičajeno / Visoko / Hitno».
- Shares: «Isteklo», «Datoteke izbrisane».
- `company.vat`: «PDV broj (P. IVA)».
- `documents.category.offerta`: «Ponuda» (decision).

## Decisions applied

- Preventivo and Offerta are both «Ponuda»; Proposta stays «Prijedlog» (`status.proposta_inviata` unchanged).
- «Carica» stays «Prenesi».
- «e-mail» everywhere; glossary entry Email → E-mail added.
- «pratiche» → «Poslovi» (glossary entry added).

## F12 — `localizedNews`

`newsFor()` removes admin-only items, so an index taken after filtering points to the wrong translation. `localizedNews` gets each item's position from its identity in the source release (`newsFor` keeps the item objects), so hidden items cannot shift the translations. Missing translations fall back to Italian. The Italian locale returns exactly `newsFor`. Tests cover: user view with a hidden item in front, admin view, Italian passthrough, fallback, and every visible item of the real `NEWS` against its original index.

## Acceptance (this checkout)

- `npx vitest run tests/unit/i18n-news.test.ts tests/unit/i18n-catalog.test.ts` — 2 files, 31 tests passed.
- `npx eslint src/i18n/messages/labels.ts src/i18n/news-hr.ts tests/unit/i18n-news.test.ts` — exit 0.
- `npx tsc --noEmit -p .` — no errors in the three owned files.
- Reread of both Croatian files line by line (gender, clitics, case after prepositions, glossary terms). One miss found during the reread («se ne računaju») was fixed. A grep for `/la`, `ao|io + si`, `Email`, `Predmet`, `pratich`, `predračun`, `učita`, `Proba`, `newslett`, `kod` finds nothing left.

## Terms still in use (new, for R2-hr)

- «Pretinac» (Casella); «Obnove/Obnova» (Rinnovi/Rinnovo); «Web projekti»; «Usluge i troškovi»; «Dodatni prostor»; «Službeni inKarma logotip»; «Automatski redoslijed»; «Samo administratori»; «Poveznice»; «Odspoji»; «Testiraj sada»; «Nije konfigurirano».
- Labels: «Odjava poslana» (in_corso); «Smeće» (trash); «Druga mapa»; «Jedan klik» / «E-mailom» / «Na web stranici»; «Samo označi»; «Trogodišnje» / «Dvogodišnje»; «Ljutito».

## Doubtful, for the R2-hr reviewer

- «Poslovi» for pratiche: the title reads well; check the body text («Organiziraj posao po područjima»).
- `mail.specialUse.trash` = «Smeće»: common in Croatian clients, but blunt.
- `tickets.sentiment.arrabbiato` = «Ljutito».
- n=6 «na vrhu rečenica odmah kaže radi li sve»: «rečenica» (sentence) for the status line; «poruka» would read more naturally.

## Open points for the next wave

- **Bundle weight (F12, not changed).** The `it` side of `labels.ts` imports `@/domain/calendar`, `@/domain/settings-validation` (zod), `@/components/files/format` (→ `@/lib/format`), `@/components/customer/document-labels` and `@/server/files/types`. Any client component that calls `useT(labels)` pulls all of them in. Per the brief the imports stay as they are. Next wave: move `EVENT_KIND_LABELS`, `COMPANY_LABELS` and `SHARE_STATUS_LABELS` into small domain modules, or keep a plain copy with a key-comparison test.
- **`news-hr.ts` now imports `@/domain/news`** (plain data, no further imports) and `./locales`. Small, but it counts toward the same client bundle if `localizedNews` is used there.
- **`common.upload` and similar keys** in `src/i18n/messages/common.ts` (other worker) should follow «Prenesi», as in the glossary.
- **`CHANGELOG.md`** must get an entry for this change (AGENTS.md requires it). This worker did not touch it; the lead should add it or assign it.
- Releases after 11: each new `NEWS` release needs a `NEWS_HR` entry. Until then `localizedNews` shows Italian for that release.
