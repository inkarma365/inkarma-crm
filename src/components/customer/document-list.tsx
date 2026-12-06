"use client";

import { Download, ExternalLink, File, FileImage, FileSpreadsheet, FileText, MoreVertical, Pencil, Presentation, Trash2 } from "lucide-react";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { formatDate, formatEuro } from "@/lib/format";
import { cn } from "@/lib/utils";
import { deleteDocumentAction } from "./document-actions";
import { DocumentEditDialog } from "./document-edit-dialog";
import { CATEGORIES, CATEGORY_LABELS, STATUS_CLASS, STATUS_LABELS, type DocCategory, type DocQuoteStatus } from "./document-labels";

/** A document as the list gets it (plain data from the server). */
export type DocumentRow = {
  id: string;
  category: DocCategory;
  title: string;
  docDate: string | null;
  amountCents: number | null;
  quoteStatus: DocQuoteStatus | null;
  notes: string | null;
  originalName: string;
  ext: string;
  size: number;
};

const INLINE = new Set(["pdf", "jpg", "png", "webp"]);

function Icon({ ext }: { ext: string }) {
  const c = "size-5";
  if (["jpg", "png", "webp"].includes(ext)) return <FileImage className={c} aria-hidden />;
  if (["xlsx", "ods", "csv"].includes(ext)) return <FileSpreadsheet className={c} aria-hidden />;
  if (ext === "pptx") return <Presentation className={c} aria-hidden />;
  if (["pdf", "docx", "odt", "txt"].includes(ext)) return <FileText className={c} aria-hidden />;
  return <File className={c} aria-hidden />;
}

const sizeLabel = (n: number) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

export function DocumentList({ docs }: { docs: DocumentRow[] }) {
  const [filter, setFilter] = useState<DocCategory | "tutti">("tutti");
  const [editing, setEditing] = useState<DocumentRow | null>(null);
  const [deleting, setDeleting] = useState<DocumentRow | null>(null);
  const [pending, start] = useTransition();
  const showFilter = docs.length > 8;
  const shown = showFilter && filter !== "tutti" ? docs.filter((d) => d.category === filter) : docs;
  const accepted = docs.filter((d) => d.category === "preventivo" && d.quoteStatus === "accettato" && d.amountCents !== null);
  const acceptedTotal = accepted.reduce((s, d) => s + (d.amountCents ?? 0), 0);

  function confirmDelete() {
    const d = deleting;
    if (!d) return;
    start(async () => {
      const r = await deleteDocumentAction(d.id);
      setDeleting(null);
      if (r.ok) toast.success("Documento eliminato");
      else toast.error(r.error);
    });
  }

  return (
    <>
      {showFilter && (
        <div role="group" aria-label="Filtra per tipo" className="mb-3 flex flex-wrap gap-1.5">
          {(["tutti", ...CATEGORIES] as const).map((c) => (
            <Button
              key={c}
              type="button"
              size="sm"
              variant={filter === c ? "secondary" : "outline"}
              aria-pressed={filter === c}
              className="h-9 md:h-7"
              onClick={() => setFilter(c)}
            >
              {c === "tutti" ? "Tutti" : CATEGORY_LABELS[c]}
            </Button>
          ))}
        </div>
      )}
      <ul className="divide-y rounded-lg border">
        {shown.map((d) => {
          const url = `/api/customer-documents/${d.id}`;
          const inline = INLINE.has(d.ext);
          return (
            <li key={d.id} className="flex items-center gap-3 px-3 py-2.5">
              <span className="text-muted-foreground">
                <Icon ext={d.ext} />
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate font-medium">{d.title}</p>
                <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted-foreground">
                  <Badge variant="outline">{CATEGORY_LABELS[d.category]}</Badge>
                  {d.quoteStatus && <Badge className={cn("border-transparent", STATUS_CLASS[d.quoteStatus])}>{STATUS_LABELS[d.quoteStatus]}</Badge>}
                  {d.docDate && <span>{formatDate(`${d.docDate}T12:00:00`)}</span>}
                  {d.amountCents !== null && <span className="tabular-nums">{formatEuro(d.amountCents)}</span>}
                  <span className="hidden sm:inline">
                    · {d.ext.toUpperCase()} · {sizeLabel(d.size)}
                  </span>
                </p>
                {d.notes && <p className="mt-0.5 line-clamp-2 text-xs text-muted-foreground">{d.notes}</p>}
              </div>
              <Button asChild variant="outline" size="sm" className="h-11 md:h-8">
                <a href={url} {...(inline ? { target: "_blank", rel: "noopener" } : { download: d.originalName })} aria-label={`${inline ? "Apri" : "Scarica"} ${d.title}`}>
                  {inline ? <ExternalLink aria-hidden /> : <Download aria-hidden />}
                  <span className="hidden sm:inline">{inline ? "Apri" : "Scarica"}</span>
                </a>
              </Button>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" size="icon" className="size-11 md:size-8" aria-label={`Altre azioni per ${d.title}`}>
                    <MoreVertical aria-hidden />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  {inline && (
                    <DropdownMenuItem asChild>
                      <a href={`${url}?download=1`} download={d.originalName}>
                        <Download aria-hidden />
                        Scarica
                      </a>
                    </DropdownMenuItem>
                  )}
                  <DropdownMenuItem onSelect={() => setEditing(d)}>
                    <Pencil aria-hidden />
                    Modifica
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem variant="destructive" onSelect={() => setDeleting(d)}>
                    <Trash2 aria-hidden />
                    Elimina
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </li>
          );
        })}
      </ul>
      {accepted.length > 0 && (
        <p className="mt-2 text-sm text-muted-foreground">
          Preventivi accettati: <span className="font-medium text-foreground tabular-nums">{formatEuro(acceptedTotal)}</span> ({accepted.length}, IVA esclusa)
        </p>
      )}

      <DocumentEditDialog doc={editing} onClose={() => setEditing(null)} />
      <AlertDialog open={deleting !== null} onOpenChange={(o) => !o && !pending && setDeleting(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Eliminare il documento?</AlertDialogTitle>
            <AlertDialogDescription>«{deleting?.title}» verrà eliminato insieme al file. L’operazione non si può annullare.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="h-11 md:h-9" disabled={pending}>
              Annulla
            </AlertDialogCancel>
            <Button type="button" variant="destructive" className="h-11 md:h-9" onClick={confirmDelete} disabled={pending}>
              Elimina
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
