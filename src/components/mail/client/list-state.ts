/**
 * Pure operations on the thread rows of a list: paging, live refresh, selection, optimistic
 * changes. A row is a conversation: its key survives new messages (the latest message id does not).
 */
import type { SpecialUse } from "@/domain/mail/types";
import type { Locale } from "@/i18n/locales";
import common from "@/i18n/messages/common";
import mailClient from "@/i18n/messages/mail-client";
import { tFor } from "@/i18n/translate";
import type { MessageListItem, MessagePage } from "@/server/mail/queries";
import type { MailScope, MailSort } from "./url-state";

export type Row = MessageListItem;

export const rowKey = (row: { accountId: string; threadId: string }): string => `${row.accountId}:${row.threadId}`;

const at = (row: Row): number => row.wokeAt ?? row.receivedAt;

/** Same order as the server: (priority,) time, id — newest first. */
export function compareRows(sort: MailSort): (a: Row, b: Row) => number {
  return (a, b) =>
    (sort === "importanza" ? (b.priority ?? 0) - (a.priority ?? 0) : 0) || at(b) - at(a) || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0);
}

export function appendPage(current: Row[], page: Row[]): Row[] {
  const known = new Set(current.map(rowKey));
  return [...current, ...page.filter((r) => !known.has(rowKey(r)))];
}

/** Rows of `fresh` that are new conversations or have a newer message than what is shown. */
export function arrivals(current: Row[], fresh: Row[]): Row[] {
  const known = new Map(current.map((r) => [rowKey(r), r]));
  const top = current.reduce((max, r) => Math.max(max, at(r)), 0);
  return fresh.filter((r) => {
    const old = known.get(rowKey(r));
    return old ? at(r) > at(old) : at(r) > top;
  });
}

/**
 * Reconciles what is shown with a freshly loaded first page: rows of the first page are replaced,
 * rows older than it (later pages) are kept, anything else disappeared on the server. With
 * `holdNew`, new arrivals are left out (they are announced instead, so the list does not jump).
 */
export function mergeRefresh(
  current: { items: Row[]; nextCursor: string | null },
  fresh: MessagePage,
  sort: MailSort,
  opts: { holdNew?: boolean } = {},
): { items: Row[]; nextCursor: string | null; held: number } {
  const incoming = opts.holdNew ? arrivals(current.items, fresh.items) : [];
  const held = new Set(incoming.map(rowKey));
  const shown = new Map(current.items.map((r) => [rowKey(r), r]));
  // a held row that is already shown stays as it was (it will move up when applied)
  const head = fresh.items.flatMap((r) => (held.has(rowKey(r)) ? (shown.get(rowKey(r)) ?? []) : r));
  head.sort(compareRows(sort));
  const last = fresh.items.at(-1);
  if (!fresh.nextCursor || !last) return { items: head, nextCursor: fresh.nextCursor, held: held.size };

  const inHead = new Set(fresh.items.map(rowKey));
  const compare = compareRows(sort);
  const tail = current.items.filter((r) => !inHead.has(rowKey(r)) && compare(last, r) < 0);
  return {
    items: [...head, ...tail],
    nextCursor: tail.length ? current.nextCursor : fresh.nextCursor,
    held: held.size,
  };
}

export function patchRows(items: Row[], keys: ReadonlySet<string>, patch: Partial<Row>): Row[] {
  return items.map((r) => (keys.has(rowKey(r)) ? { ...r, ...patch } : r));
}

export function removeRows(items: Row[], keys: ReadonlySet<string>): Row[] {
  return items.filter((r) => !keys.has(rowKey(r)));
}

/** Every key between two rows, both included (Shift+click). */
export function rangeKeys(items: Row[], from: string, to: string): string[] {
  const a = items.findIndex((r) => rowKey(r) === from);
  const b = items.findIndex((r) => rowKey(r) === to);
  if (b === -1) return [];
  if (a === -1) return [to];
  return items.slice(Math.min(a, b), Math.max(a, b) + 1).map(rowKey);
}

/** The message ids the bulk actions apply to. */
export function idsOfRows(rows: Row[]): string[] {
  return [...new Set(rows.flatMap((r) => r.ids))];
}

/** The row `delta` steps from `key` (the first row when nothing is current), clamped to the list. */
export function neighbourRow(items: Row[], key: string | null, delta: number): Row | null {
  if (!items.length) return null;
  const i = items.findIndex((r) => rowKey(r) === key);
  if (i === -1) return items[0];
  return items[Math.min(Math.max(i + delta, 0), items.length - 1)];
}

/** Where to go when the rows in `gone` leave the list: the next one after the current, else before. */
export function rowAfterRemoval(items: Row[], current: string, gone: ReadonlySet<string>): Row | null {
  const i = items.findIndex((r) => rowKey(r) === current);
  if (i === -1) return null;
  return items.slice(i + 1).find((r) => !gone.has(rowKey(r))) ?? items.slice(0, i).findLast((r) => !gone.has(rowKey(r))) ?? null;
}

export const rowOfMessage = (items: Row[], messageId: string): Row | null => items.find((r) => r.ids.includes(messageId)) ?? null;

export type Removal = "archive" | "trash" | "deleteForever" | "spam" | "notSpam" | "snooze" | "unsnooze" | "move";

/**
 * Whether an action takes a row out of the list being shown, so it can disappear at once.
 * When unsure the answer is «no»: the live refresh removes it a moment later.
 */
export function leavesList(action: Removal, scope: MailScope, folderUse: SpecialUse, targetFolderId?: string): boolean {
  const view = scope.kind === "view" ? scope.view : null;
  const inbox = scope.kind === "account" ? !scope.folderId || folderUse === "inbox" : view === "arrivo" || view === "importanti";
  switch (action) {
    case "archive":
      if (scope.kind === "view") return inbox;
      return folderUse !== "archive" && folderUse !== "sent" && folderUse !== "drafts";
    case "trash":
      return folderUse !== "trash" && view !== "rimandate";
    case "deleteForever":
      return true;
    case "spam":
      return view !== "spam" && folderUse !== "junk" && folderUse !== "sent";
    case "notSpam":
      return view === "spam" || (scope.kind === "account" && !!scope.folderId && folderUse === "junk");
    case "snooze":
      return view !== "rimandate" && (inbox || view === "rispondere" || view === "newsletter");
    case "unsnooze":
      return view === "rimandate";
    case "move":
      // an account scope shows one folder; moving elsewhere empties the row
      return scope.kind === "account" && targetFolderId !== scope.folderId;
  }
}

/** One sentence for the actions that could not be done on every message. */
export function failureText(failed: { error: string }[], total: number, locale: Locale = "it"): string {
  const t = tFor(mailClient, locale);
  const reason = failed[0]?.error ?? tFor(common, locale)("error");
  if (failed.length >= total) return reason;
  return failed.length === 1 ? t("actions.notUpdated", { reason }) : t.plural("actions.notUpdatedMany", failed.length, { reason });
}
