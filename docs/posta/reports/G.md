# Report G — Impostazioni della posta e Iscrizioni

## Pages

| Route | What |
|---|---|
| `/posta/impostazioni` | redirects to `caselle`; layout is admin only (`requireAdmin`) with its own sub-nav |
| `…/caselle` | list (stamp, sync state, unread, «Apri»), drag and up/down order, «Opzioni della posta» (`settings.mail`) |
| `…/caselle/nuova` | 3-step wizard, «Prova connessione» with separate IMAP and SMTP outcomes |
| `…/caselle/[id]?scheda=` | `generale`, `server`, `assistente`, `notifiche`, `cartelle`, `pericolo`; «Sincronizza ora» |
| `…/assistente` | key status, budget bar, default models, base instructions, model test, rule suggestions, costs (this or previous month) |
| `…/conoscenza`, `…/conoscenza/[id]` | list, editor with safe markdown preview, .md/.txt upload, per-mailbox weight; id `nuovo` = new |
| `…/skill`, `…/skill/[id]` | list, import with preview, editor with extra files and mailbox modes; id `nuova` = new |
| `…/regole` | ordered list, «Quando … allora …» dialog, «Applica ora» with count and confirmation |
| `/posta/iscrizioni` | headline, filters, row and bulk actions, confirmations, outcomes; operators see their mailboxes only |

Each folder of pages has an `actions.ts`; settings actions call `requireAdmin()` first, subscription
actions `requireUser()`. Components are in `src/components/mail/settings/**` and `.../subscriptions/**`.
`settings-nav.tsx` has the «Posta» item. Nothing here is exported for other agents to use.

## Server logic added (in my folders)

- `caselle/test-connection.ts`: `connectionCredentials`, `testAccountConnection`. The stored password is
  only used with the stored hosts, ports, user and security; otherwise it must be typed again.
- `caselle/actions.ts`: `setFolderSyncAction` writes `mail_folder.syncEnabled` directly (inbox cannot be
  switched off); `deleteAccountAction` also removes the upload folders of the mailbox's drafts.

## Decisions DESIGN did not cover

- A mailbox, document or skill page whose record no longer exists redirects to its list.
- Administrators without an access row show as notified; changing notifications never grants access.
- A model must support tools when a mailbox using it has a «Quando serve» skill (checked on save in the
  mailbox, skill and assistant screens).
- «Disiscrivi» runs at once only for a single one-click sender. Email and bulk unsubscribes, and any
  with «archivia/elimina», confirm first, showing recipients, subjects and who is left out.
- «e archivia/elimina tutte» runs only if the unsubscribe did not fail.
- In bulk, link-only senders become «Da confermare»; each is opened and confirmed from its row.
- Rules on a category move or mark mail only after triage; the editor says so.

## Changes wanted in files I don't own

- Optional: move the folder switch into `src/server/mail` (e.g. `setFolderSync(db, admin, accountId,
  folderId, enabled)`).

## Checks

`tsc --noEmit` clean, `eslint` clean on my files, `vitest run` 2130 passed, 3 skipped (my 30 are in
`tests/unit/mail-settings-*.test.ts`). Another session was editing the checkout during the work; some
earlier full runs failed in its tests only.

## Unfinished / known weak

- Nothing was seen in a browser (not allowed here): 360 px, dark mode, the stacking subscriptions table,
  drag and drop and the dialogs need a visual and E2E pass. Server actions have no tests of their own.
- The rules page counts matches for every rule on each load (scans the inbox rows each time).
- Subscriptions are not paginated.
- A folder switched off keeps the messages already downloaded.
