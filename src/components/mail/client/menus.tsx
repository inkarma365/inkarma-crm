"use client";

/** «Sposta» and «Rimanda»: the same menus for the reader, the bulk bar and the narrow screens. */
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { SPECIAL_USE_ORDER } from "@/domain/mail/types";
import { useLocale, useT } from "@/i18n/client";
import labels from "@/i18n/messages/labels";
import mailClient from "@/i18n/messages/mail-client";
import type { AccountCount } from "@/server/mail/queries";
import { folderTree, romeInputToDate, snoozeOptions, type SnoozeOption } from "./format";
import { folderLabel } from "./url-state";

/**
 * Folders of one mailbox; with rows of several mailboxes only the special folders every mailbox
 * has (`account` is then null).
 */
export function MoveMenu({
  account,
  currentFolderId,
  onMove,
  children,
}: {
  account: AccountCount | null;
  currentFolderId?: string | null;
  onMove: (folder: string, label: string) => void;
  /** The trigger button. */
  children: React.ReactNode;
}) {
  const t = useT(mailClient);
  const tl = useT(labels);
  const locale = useLocale();
  const targets = account
    ? folderTree(account.folders)
        .filter(({ folder }) => folder.id !== currentFolderId && folder.specialUse !== "drafts" && folder.specialUse !== "sent")
        .map(({ folder, depth }) => ({ value: folder.id, label: folderLabel(folder, locale), depth }))
    : SPECIAL_USE_ORDER.filter((use) => use === "inbox" || use === "archive" || use === "junk" || use === "trash").map((use) => ({
        value: use as string,
        label: tl(`mail.specialUse.${use as "inbox" | "archive" | "junk" | "trash"}`),
        depth: 0,
      }));
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>{children}</DropdownMenuTrigger>
      <DropdownMenuContent className="max-h-80 w-56">
        <DropdownMenuLabel>{t("menus.moveTo")}</DropdownMenuLabel>
        <DropdownMenuSeparator />
        {targets.length === 0 && <DropdownMenuItem disabled>{t("menus.noOtherFolder")}</DropdownMenuItem>}
        {targets.map((t) => (
          <DropdownMenuItem key={t.value} onSelect={() => onMove(t.value, t.label)} style={{ paddingLeft: `${0.5 + t.depth * 0.875}rem` }}>
            {t.label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function SnoozeMenu({
  snoozed,
  onSnooze,
  children,
}: {
  /** Shows «Riporta in arrivo». */
  snoozed?: boolean;
  onSnooze: (until: Date | null) => void;
  children: React.ReactNode;
}) {
  const t = useT(mailClient);
  const locale = useLocale();
  const [custom, setCustom] = useState(false);
  // computed when the menu opens, and kept while it closes
  const [options, setOptions] = useState<SnoozeOption[]>([]);
  return (
    <>
      <DropdownMenu onOpenChange={(open) => open && setOptions(snoozeOptions(new Date(), locale))}>
        <DropdownMenuTrigger asChild>{children}</DropdownMenuTrigger>
        <DropdownMenuContent className="w-72">
          <DropdownMenuLabel>{t("menus.snoozeTo")}</DropdownMenuLabel>
          <DropdownMenuSeparator />
          {options.map((o) => (
            <DropdownMenuItem key={o.id} onSelect={() => onSnooze(o.at)} className="justify-between gap-3">
              <span>{o.label}</span>
              <span className="text-xs text-muted-foreground">{o.hint}</span>
            </DropdownMenuItem>
          ))}
          <DropdownMenuItem onSelect={() => setCustom(true)}>{t("menus.pickDate")}</DropdownMenuItem>
          {snoozed && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => onSnooze(null)}>{t("menus.unsnoozeNow")}</DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      {custom && <SnoozeDialog onClose={() => setCustom(false)} onSnooze={onSnooze} />}
    </>
  );
}

function SnoozeDialog({ onClose, onSnooze }: { onClose: () => void; onSnooze: (until: Date) => void }) {
  const t = useT(mailClient);
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const until = romeInputToDate(value);
            if (!until || until.getTime() <= Date.now()) return setError(t("menus.pickFuture"));
            onSnooze(until);
            onClose();
          }}
          className="grid gap-4"
        >
          <DialogHeader>
            <DialogTitle>{t("menus.snoozeTitle")}</DialogTitle>
            <DialogDescription>{t("menus.snoozeDescription")}</DialogDescription>
          </DialogHeader>
          <label className="grid gap-1.5 text-sm font-medium">
            {t("menus.dateTime")}
            <Input type="datetime-local" required value={value} onChange={(e) => setValue(e.target.value)} />
          </label>
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              {t("cancel")}
            </Button>
            <Button type="submit">{t("act.snooze")}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
