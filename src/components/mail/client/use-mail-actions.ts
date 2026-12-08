"use client";

import { useCallback } from "react";
import { toast } from "sonner";
import {
  archiveAction,
  correctTriageAction,
  deleteForeverAction,
  markReadAction,
  moveAction,
  notSpamAction,
  setFlaggedAction,
  snoozeAction,
  spamAction,
  trashAction,
  type MailActionResult,
} from "@/app/(app)/posta/actions";
import type { Category, Priority, SpecialUse } from "@/domain/mail/types";
import { useLocale, useT } from "@/i18n/client";
import { INTL_TAG, type Locale } from "@/i18n/locales";
import mailClient from "@/i18n/messages/mail-client";
import { tFor } from "@/i18n/translate";
import { failureText, leavesList, patchRows, removeRows, rowKey, type Removal, type Row } from "./list-state";
import { useMail } from "./use-mail-events";
import type { MailList } from "./use-mail-list";
import type { OpenThread } from "./use-thread";
import type { MailScope } from "./url-state";

/** What an action applies to: a row of the list, or the open conversation when it has no row. */
export type Target = { key: string; ids: string[]; folderUse: SpecialUse };

export const targetOfRow = (row: Row): Target => ({ key: rowKey(row), ids: row.ids, folderUse: row.folderUse });

export type MailOperation =
  | { type: "archive" }
  | { type: "trash" }
  | { type: "deleteForever" }
  | { type: "spam" }
  | { type: "notSpam" }
  | { type: "read"; seen: boolean }
  | { type: "star"; flagged: boolean }
  /** `folder`: a folder id or a special use; `label` is its name for the confirmation. */
  | { type: "move"; folder: string; label: string }
  | { type: "snooze"; until: Date | null }
  | { type: "correct"; category?: Category; priority?: Priority };

const BATCH = 500;
const when = (locale: Locale) =>
  new Intl.DateTimeFormat(INTL_TAG[locale], { timeZone: "Europe/Rome", weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });

function send(operation: MailOperation, ids: string[]): Promise<MailActionResult> {
  switch (operation.type) {
    case "archive":
      return archiveAction(ids);
    case "trash":
      return trashAction(ids);
    case "deleteForever":
      return deleteForeverAction(ids);
    case "spam":
      return spamAction(ids);
    case "notSpam":
      return notSpamAction(ids);
    case "read":
      return markReadAction(ids, operation.seen);
    case "star":
      return setFlaggedAction(ids, operation.flagged);
    case "move":
      return moveAction(ids, operation.folder);
    case "snooze":
      return snoozeAction(ids, operation.until?.getTime() ?? null);
    case "correct":
      return correctTriageAction(ids, { category: operation.category, priority: operation.priority });
  }
}

const removalOf = (op: MailOperation): Removal | null => {
  if (op.type === "read" || op.type === "star" || op.type === "correct") return null;
  if (op.type === "snooze") return op.until ? "snooze" : "unsnooze";
  return op.type;
};

function confirmation(op: MailOperation, n: number, locale: Locale): string | null {
  const t = tFor(mailClient, locale);
  const many = n > 1;
  switch (op.type) {
    case "archive":
      return many ? t.plural("actions.archivedMany", n) : t("actions.archived");
    case "trash":
      return many ? t.plural("actions.trashedMany", n) : t("actions.trashed");
    case "deleteForever":
      return many ? t.plural("actions.deletedMany", n) : t("actions.deleted");
    case "spam":
      return many ? t.plural("actions.spammedMany", n) : t("actions.spammed");
    case "notSpam":
      return t("actions.notSpam");
    case "move":
      return t("actions.moved", { label: op.label });
    case "snooze":
      return op.until ? t("actions.snoozed", { when: when(locale).format(op.until) }) : t("actions.unsnoozed");
    case "correct":
      return t("actions.corrected");
    default:
      return null;
  }
}

export function useMailActions(
  scope: MailScope,
  list: MailList,
  thread: OpenThread,
  /** Search results span every folder: archiving or postponing does not take a row out of them. */
  searching: boolean,
  /** Called before the rows leave the list, to move the reader elsewhere. */
  onLeaving: (keys: ReadonlySet<string>) => void,
) {
  const t = useT(mailClient);
  const locale = useLocale();
  const { refreshCounts } = useMail();
  const { mutate, refresh } = list;
  const { patch, reload } = thread;

  return useCallback(
    async (operation: MailOperation, targets: Target[]) => {
      if (!targets.length) return;
      const ids = [...new Set(targets.flatMap((t) => t.ids))];
      let removal = removalOf(operation);
      if (searching && (removal === "archive" || removal === "snooze")) removal = null;
      const gone = new Set(
        removal
          ? targets
              .filter((t) => leavesList(removal, scope, t.folderUse, operation.type === "move" ? operation.folder : undefined))
              .map((t) => t.key)
          : [],
      );
      const keys = new Set(targets.map((t) => t.key));

      const undo: (() => void)[] = [];
      if (operation.type === "read") {
        undo.push(mutate((items) => patchRows(items, keys, { seen: operation.seen })), patch(ids, { seen: operation.seen }));
      } else if (operation.type === "star") {
        undo.push(mutate((items) => patchRows(items, keys, { flagged: operation.flagged })), patch(ids, { flagged: operation.flagged }));
      } else if (gone.size) {
        onLeaving(gone);
        undo.push(mutate((items) => removeRows(items, gone)));
      }
      const rollback = () => undo.reverse().forEach((u) => u());

      const failed: { error: string }[] = [];
      try {
        for (let i = 0; i < ids.length; i += BATCH) {
          const result = await send(operation, ids.slice(i, i + BATCH));
          if (!result.ok) {
            rollback();
            toast.error(result.error);
            refresh();
            return;
          }
          failed.push(...result.failed);
        }
      } catch {
        rollback();
        toast.error(t("actions.offline"));
        // the rollback puts back a snapshot: another action that succeeded meanwhile comes back from the server
        refresh();
        return;
      }

      if (failed.length) {
        if (failed.length >= ids.length) rollback();
        toast.error(failureText(failed, ids.length, locale));
      } else {
        const message = confirmation(operation, targets.length, locale);
        if (message) toast.success(message);
      }
      // reading and starring need no reload: what is on screen is already right
      if (failed.length || (operation.type !== "read" && operation.type !== "star")) {
        refresh();
        reload();
      }
      refreshCounts();
    },
    [scope, searching, mutate, refresh, patch, reload, refreshCounts, onLeaving, t, locale],
  );
}

export type RunMailAction = ReturnType<typeof useMailActions>;
