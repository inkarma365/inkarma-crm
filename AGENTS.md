<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## Changelog (obbligatorio)

- Ogni modifica va annotata in [CHANGELOG.md](CHANGELOG.md): è il changelog tecnico con cui il team di agenti si passa le informazioni (SHA, migrazioni, variabili, trappole, questioni aperte). Leggilo prima di iniziare.
- Se la modifica si vede usando il CRM, aggiungi anche una novità in `src/domain/news.ts`: nuova uscita in cima con `n` successivo, in italiano semplice per chi non è uno sviluppatore (niente gergo tecnico), `adminOnly` per ciò che riguarda solo gli amministratori. Non modificare né rinumerare le uscite già pubblicate.

## Testi dell'interfaccia: italiano e croato (obbligatorio)

- Nessun testo per gli operatori scritto a mano nel codice: va in un catalogo `src/i18n/messages/<area>.ts` con italiano e
  croato e si usa con `getT` (server) o `useT` (client). Croato secondo `docs/i18n/GLOSSARIO.md`; i plurali con `plural()`.
- Notifiche, email al team, promemoria, eventi di calendario e testi dell'AI per gli operatori si compongono nella lingua di
  chi li riceve (`user.locale`), mai in quella di chi compie l'azione; nel codice dei worker la lingua è un parametro.
- Restano solo in italiano le cose per i clienti: email ai clienti, `/s`, `/firma`, `/t`, `/preventivo`, PDF.
- Ogni novità in `src/domain/news.ts` ha la traduzione in `src/i18n/news-hr.ts`.
- `npm test` include il controllo dei cataloghi e `i18n-scan`: non deve trovare testi nuovi scritti a mano.
