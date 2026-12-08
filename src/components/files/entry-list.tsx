"use client";

import {
  ArrowDown,
  ArrowUp,
  Download,
  File as FileIcon,
  FileArchive,
  FileAudio,
  FileCode,
  FileImage,
  FileSpreadsheet,
  FileText,
  FileVideo,
  Folder,
  FolderDown,
  MoreVertical,
  MoveRight,
  Pencil,
  Share2,
  Trash2,
  type LucideIcon,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useLocale, useT } from "@/i18n/client";
import filesBrowser from "@/i18n/messages/files-browser";
import { cn } from "@/lib/utils";
import { fileKind, formatBytes, formatModified, type FileKind } from "./format";
import { downloadHref, zipHref } from "./paths";
import type { SortKey, SortState } from "./sort";
import type { ClientEntry, StorageId } from "./types";

const ICONS: Record<FileKind, LucideIcon> = {
  folder: Folder,
  image: FileImage,
  pdf: FileText,
  archive: FileArchive,
  audio: FileAudio,
  video: FileVideo,
  text: FileText,
  sheet: FileSpreadsheet,
  doc: FileText,
  code: FileCode,
  file: FileIcon,
};

export function EntryIcon({ entry, className }: { entry: Pick<ClientEntry, "name" | "type">; className?: string }) {
  const kind = fileKind(entry);
  const Icon = ICONS[kind];
  return <Icon aria-hidden className={cn("size-5 shrink-0", kind === "folder" ? "fill-amber-400/25 text-amber-600 dark:text-amber-400" : "text-muted-foreground", className)} />;
}

export type EntryAction = "share" | "rename" | "move" | "delete";

type Common = {
  storage: StorageId;
  selected: ReadonlySet<string>;
  onToggle: (path: string) => void;
  onOpen: (entry: ClientEntry) => void;
  onAction: (action: EntryAction, entry: ClientEntry) => void;
  now: Date;
};

/** The "⋯" menu of a row. */
function EntryMenu({ entry, storage, onAction }: { entry: ClientEntry; storage: StorageId; onAction: Common["onAction"] }) {
  const t = useT(filesBrowser);
  const isDir = entry.type === "dir";
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button" variant="ghost" size="icon" className="size-11 md:size-8" aria-label={t("list.menuOf", { name: entry.name })}>
          <MoreVertical aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-48">
        <DropdownMenuItem asChild className="min-h-11 md:min-h-0">
          <a href={isDir ? zipHref(storage, [entry.path]) : downloadHref(storage, entry.path)} download>
            {isDir ? <FolderDown aria-hidden /> : <Download aria-hidden />}
            {isDir ? t("list.zip") : t("list.download")}
          </a>
        </DropdownMenuItem>
        <DropdownMenuItem className="min-h-11 md:min-h-0" onSelect={() => onAction("share", entry)}>
          <Share2 aria-hidden />
          {t("list.share")}
        </DropdownMenuItem>
        <DropdownMenuItem className="min-h-11 md:min-h-0" onSelect={() => onAction("rename", entry)}>
          <Pencil aria-hidden />
          {t("list.rename")}
        </DropdownMenuItem>
        <DropdownMenuItem className="min-h-11 md:min-h-0" onSelect={() => onAction("move", entry)}>
          <MoveRight aria-hidden />
          {t("list.move")}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem variant="destructive" className="min-h-11 md:min-h-0" onSelect={() => onAction("delete", entry)}>
          <Trash2 aria-hidden />
          {t("list.remove")}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** A folder opens inside the page (a button: browsing must not trigger the "leave while uploading" guard); a file downloads. */
function NameCell({ entry, storage, onOpen, className }: { entry: ClientEntry; storage: StorageId; onOpen: Common["onOpen"]; className?: string }) {
  const cls = cn("flex min-w-0 items-center gap-3 text-left font-medium underline-offset-4 hover:underline focus-visible:underline focus-visible:outline-none", className);
  if (entry.type === "dir") {
    return (
      <button type="button" onClick={() => onOpen(entry)} className={cls}>
        <EntryIcon entry={entry} />
        <span className="truncate">{entry.name}</span>
      </button>
    );
  }
  return (
    <a href={downloadHref(storage, entry.path)} download className={cls}>
      <EntryIcon entry={entry} />
      <span className="truncate">{entry.name}</span>
    </a>
  );
}

function SortHeader({ label, k, sort, onSort, className }: { label: string; k: SortKey; sort: SortState; onSort: (k: SortKey) => void; className?: string }) {
  const t = useT(filesBrowser);
  const active = sort.key === k;
  return (
    <TableHead aria-sort={active ? (sort.dir === "asc" ? "ascending" : "descending") : "none"} className={className}>
      <button type="button" onClick={() => onSort(k)} className="-mx-1 inline-flex items-center gap-1 rounded px-1 py-1 font-medium hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none">
        {label}
        {active && (sort.dir === "asc" ? <ArrowUp className="size-3.5" aria-hidden /> : <ArrowDown className="size-3.5" aria-hidden />)}
        <span className="sr-only">{active ? (sort.dir === "asc" ? t("list.ascending") : t("list.descending")) : t("list.sortBy")}</span>
      </button>
    </TableHead>
  );
}

export function EntryList({
  entries,
  sort,
  onSort,
  onToggleAll,
  ...common
}: Common & { entries: ClientEntry[]; sort: SortState; onSort: (k: SortKey) => void; onToggleAll: () => void }) {
  const { selected, now, storage } = common;
  const t = useT(filesBrowser);
  const locale = useLocale();
  const allSelected = entries.length > 0 && entries.every((e) => selected.has(e.path));
  const someSelected = !allSelected && entries.some((e) => selected.has(e.path));
  return (
    <>
      {/* phone: cards, 44 px targets */}
      <ul className="divide-y rounded-lg border md:hidden" aria-label={t("list.ariaFiles")}>
        {entries.map((e) => (
          <li key={e.path} className={cn("flex items-center gap-1 pr-1 pl-1", selected.has(e.path) && "bg-muted/50")}>
            <label className="flex size-11 shrink-0 cursor-pointer items-center justify-center">
              <Checkbox checked={selected.has(e.path)} onCheckedChange={() => common.onToggle(e.path)} aria-label={t("list.selectOne", { name: e.name })} className="size-5" />
            </label>
            <div className="min-w-0 flex-1 py-2">
              <NameCell entry={e} storage={storage} onOpen={common.onOpen} />
              <p className="mt-0.5 truncate pl-8 text-xs text-muted-foreground">{[e.type === "file" ? formatBytes(e.size, locale) : null, formatModified(e.modifiedAt, now, locale)].filter((x) => x && x !== "—").join(" · ")}</p>
            </div>
            <EntryMenu entry={e} storage={storage} onAction={common.onAction} />
          </li>
        ))}
      </ul>

      {/* desktop: sortable table */}
      <div className="hidden overflow-hidden rounded-lg border md:block">
        <Table>
          <TableHeader>
            <TableRow className="bg-muted/40 hover:bg-muted/40">
              <TableHead className="w-10">
                <Checkbox
                  checked={allSelected ? true : someSelected ? "indeterminate" : false}
                  onCheckedChange={onToggleAll}
                  aria-label={t("list.selectAll")}
                />
              </TableHead>
              <SortHeader label={t("list.name")} k="name" sort={sort} onSort={onSort} />
              <SortHeader label={t("list.size")} k="size" sort={sort} onSort={onSort} className="w-32 text-right" />
              <SortHeader label={t("list.modified")} k="modified" sort={sort} onSort={onSort} className="w-44" />
              <TableHead className="w-12">
                <span className="sr-only">{t("list.actions")}</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {entries.map((e) => (
              <TableRow key={e.path} data-state={selected.has(e.path) ? "selected" : undefined}>
                <TableCell>
                  <Checkbox checked={selected.has(e.path)} onCheckedChange={() => common.onToggle(e.path)} aria-label={t("list.selectOne", { name: e.name })} />
                </TableCell>
                <TableCell className="max-w-0">
                  <NameCell entry={e} storage={storage} onOpen={common.onOpen} />
                </TableCell>
                <TableCell className="text-right whitespace-nowrap text-muted-foreground tabular-nums">{e.type === "file" ? formatBytes(e.size, locale) : "—"}</TableCell>
                <TableCell className="whitespace-nowrap text-muted-foreground">{formatModified(e.modifiedAt, now, locale)}</TableCell>
                <TableCell className="text-right">
                  <EntryMenu entry={e} storage={storage} onAction={common.onAction} />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </>
  );
}
