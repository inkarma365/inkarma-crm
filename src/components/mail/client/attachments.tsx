"use client";

import { Download, ExternalLink, File, FileArchive, FileAudio, FileImage, FileSpreadsheet, FileText, FileVideo, type LucideIcon } from "lucide-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import type { AttachmentMeta } from "@/domain/mail/types";
import { canOpenInline, fileKind, formatBytes, type FileKind } from "./format";

const ICONS: Record<FileKind, LucideIcon> = {
  immagine: FileImage,
  pdf: FileText,
  foglio: FileSpreadsheet,
  documento: FileText,
  archivio: FileArchive,
  audio: FileAudio,
  video: FileVideo,
  file: File,
};

const url = (messageId: string, partId: string) =>
  `/api/posta/allegati/${encodeURIComponent(messageId)}/${encodeURIComponent(partId)}`;

export function Attachments({ messageId, items }: { messageId: string; items: AttachmentMeta[] }) {
  if (!items.length) return null;
  return (
    <ul aria-label="Allegati" className="flex flex-wrap gap-2">
      {items.map((a) => {
        const Icon = ICONS[fileKind(a.mime, a.filename)];
        const name = a.filename || "Allegato senza nome";
        return (
          <li key={a.partId} className="max-w-full">
            <DropdownMenu>
              <DropdownMenuTrigger className="flex min-h-11 max-w-full items-center gap-2 rounded-lg border px-3 text-left text-sm outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring md:min-h-9">
                <Icon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
                <span className="truncate">{name}</span>
                <span className="shrink-0 text-xs text-muted-foreground">{formatBytes(a.size)}</span>
              </DropdownMenuTrigger>
              <DropdownMenuContent className="w-40">
                {canOpenInline(a.mime) && (
                  <DropdownMenuItem asChild>
                    <a href={`${url(messageId, a.partId)}?inline=1`} target="_blank" rel="noopener noreferrer">
                      <ExternalLink aria-hidden /> Apri
                    </a>
                  </DropdownMenuItem>
                )}
                <DropdownMenuItem asChild>
                  <a href={url(messageId, a.partId)} download={a.filename || true}>
                    <Download aria-hidden /> Scarica
                  </a>
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </li>
        );
      })}
    </ul>
  );
}
