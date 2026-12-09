"use client";

import { Loader2 } from "lucide-react";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { updateKeyAction } from "@/app/(app)/impostazioni/api/actions";
import { CONTROL, FormError, FormField } from "@/components/mail/settings/fields";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useT } from "@/i18n/client";
import messages from "@/i18n/messages/api-settings";
import { splitCidrs } from "./new-key-dialog";
import { QuotaFields, quotaDiff, type QuotaValues } from "./quota-fields";
import { ScopePicker } from "./scope-picker";

export type EditableKey = {
  id: string;
  name: string;
  note: string;
  scopes: string[];
  allowedCidrs: string[] | null;
  quotas: QuotaValues;
};

/** Edit of a live key: name, note and CIDR freely; scopes and limits only downwards. */
export function EditKeyDialog({ keyRow, onClose }: { keyRow: EditableKey | null; onClose: () => void }) {
  return (
    <Dialog open={keyRow !== null} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
        {keyRow && <EditForm key={keyRow.id} k={keyRow} onClose={onClose} />}
      </DialogContent>
    </Dialog>
  );
}

function EditForm({ k, onClose }: { k: EditableKey; onClose: () => void }) {
  const t = useT(messages);
  const [name, setName] = useState(k.name);
  const [note, setNote] = useState(k.note);
  const [scopes, setScopes] = useState<string[]>(k.scopes);
  const [cidrs, setCidrs] = useState((k.allowedCidrs ?? []).join("\n"));
  const [quotas, setQuotas] = useState<QuotaValues>(k.quotas);
  const [error, setError] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const removed = k.scopes.filter((s) => !scopes.includes(s)).length;

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const patch: Record<string, unknown> = {};
    if (name.trim() !== k.name) patch.name = name;
    if (note.trim() !== k.note) patch.note = note;
    if (removed > 0) patch.scopes = scopes;
    const list = splitCidrs(cidrs);
    if (list.join(",") !== (k.allowedCidrs ?? []).join(",")) patch.allowedCidrs = list;
    const q = quotaDiff(quotas, k.quotas);
    if (q) patch.quotas = q;
    if (Object.keys(patch).length === 0) {
      onClose();
      return;
    }
    start(async () => {
      const r = await updateKeyAction(k.id, patch);
      if (!r.ok) {
        setError(r.error);
        return;
      }
      toast.success(t("editKey.updated"));
      onClose();
    });
  }

  return (
    <form onSubmit={submit} className="grid gap-5">
      <DialogHeader>
        <DialogTitle>{t("editKey.title", { name: k.name })}</DialogTitle>
        <DialogDescription>{t("editKey.description")}</DialogDescription>
      </DialogHeader>
      <div className="grid gap-3 sm:grid-cols-2">
        <FormField label={t("editKey.name")}>
          {(id) => <Input id={id} className={CONTROL} value={name} onChange={(e) => setName(e.target.value)} maxLength={80} required />}
        </FormField>
        <FormField label={t("editKey.ips")} hint={t("editKey.ipsHint")}>
          {(id, d) => <Textarea id={id} aria-describedby={d} value={cidrs} onChange={(e) => setCidrs(e.target.value)} rows={2} className="font-mono text-xs" />}
        </FormField>
      </div>
      <FormField label={t("editKey.note")}>
        {(id) => <Textarea id={id} value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} rows={2} />}
      </FormField>
      <fieldset className="grid gap-3">
        <legend className="text-sm font-semibold">{t("editKey.scopes")}</legend>
        <ScopePicker selected={scopes} onChange={setScopes} allowed={k.scopes} />
      </fieldset>
      <fieldset className="grid gap-3">
        <legend className="text-sm font-semibold">{t("editKey.limits")}</legend>
        <QuotaFields value={quotas} max={k.quotas} onChange={setQuotas} />
      </fieldset>
      <FormError error={error} />
      <DialogFooter>
        <DialogClose asChild>
          <Button type="button" variant="outline" className="h-11 md:h-8" disabled={busy}>
            {t("editKey.cancel")}
          </Button>
        </DialogClose>
        <Button type="submit" className="h-11 md:h-8" disabled={busy || !name.trim() || scopes.length === 0}>
          {busy && <Loader2 className="animate-spin" aria-hidden />}
          {t("editKey.save")}
        </Button>
      </DialogFooter>
    </form>
  );
}
