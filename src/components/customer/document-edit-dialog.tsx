"use client";

import { Loader2 } from "lucide-react";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { centsToInput } from "@/domain/money";
import { useT } from "@/i18n/client";
import common from "@/i18n/messages/common";
import customersDocuments from "@/i18n/messages/customers-documents";
import { updateDocumentAction } from "./document-actions";
import { DocumentFields, type DocumentFormValues } from "./document-fields";
import type { DocumentRow } from "./document-list";

/** "Modifica documento": the data only, the file stays as uploaded. */
export function DocumentEditDialog({ doc, onClose }: { doc: DocumentRow | null; onClose: () => void }) {
  return (
    <Dialog open={doc !== null} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-lg">{doc && <EditForm key={doc.id} doc={doc} onDone={onClose} />}</DialogContent>
    </Dialog>
  );
}

function EditForm({ doc, onDone }: { doc: DocumentRow; onDone: () => void }) {
  const t = useT(customersDocuments);
  const tc = useT(common);
  const [f, setF] = useState<DocumentFormValues>({
    category: doc.category,
    title: doc.title,
    docDate: doc.docDate ?? "",
    amount: doc.amountCents === null ? "" : centsToInput(doc.amountCents),
    quoteStatus: doc.quoteStatus ?? "bozza",
    notes: doc.notes ?? "",
  });
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!f.title.trim()) return setError(t("titleMissing"));
    start(async () => {
      const r = await updateDocumentAction(doc.id, f);
      if (!r.ok) return setError(r.error);
      toast.success(t("edit.done"));
      onDone();
    });
  }

  return (
    <form onSubmit={submit} noValidate className="grid gap-4">
      <DialogHeader>
        <DialogTitle>{t("edit.title")}</DialogTitle>
        <DialogDescription className="truncate">{doc.originalName}</DialogDescription>
      </DialogHeader>
      <DocumentFields value={f} onChange={setF} disabled={pending} />
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <DialogFooter>
        <DialogClose asChild>
          <Button type="button" variant="outline" className="h-11 md:h-9" disabled={pending}>
            {tc("cancel")}
          </Button>
        </DialogClose>
        <Button type="submit" className="h-11 md:h-9" disabled={pending}>
          {pending && <Loader2 className="animate-spin" aria-hidden />}
          {tc("save")}
        </Button>
      </DialogFooter>
    </form>
  );
}
