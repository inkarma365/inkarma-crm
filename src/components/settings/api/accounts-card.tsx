"use client";

import { Bot, Loader2, Mail, MoreHorizontal, Pencil, Power, PowerOff, Plus } from "lucide-react";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import {
  createServiceAccountAction,
  renameServiceAccountAction,
  setServiceAccountActiveAction,
  setServiceMailAccessAction,
} from "@/app/(app)/impostazioni/api/actions";
import { CheckRow, CONTROL, FormError, FormField } from "@/components/mail/settings/fields";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { useHydrated } from "@/hooks/use-hydrated";
import { cn } from "@/lib/utils";
import { SettingsCard } from "../section";

export type AccountView = { id: string; name: string; active: boolean; keys: number; mailboxIds: string[] };
export type MailboxView = { id: string; name: string; email: string };

type Dlg = { kind: "new" } | { kind: "rename"; account: AccountView } | { kind: "mail"; account: AccountView } | null;

/** Service accounts (the identity a key acts as): create, rename, deactivate and the mailboxes they may use. */
export function AccountsCard({ accounts, mailboxes }: { accounts: AccountView[]; mailboxes: MailboxView[] }) {
  const hydrated = useHydrated();
  const [dlg, setDlg] = useState<Dlg>(null);
  const [busy, start] = useTransition();

  function toggleActive(a: AccountView) {
    start(async () => {
      const r = await setServiceAccountActiveAction(a.id, !a.active);
      if (!r.ok) toast.error(r.error);
      else toast.success(a.active ? `${a.name} disattivato: le sue chiavi non funzionano più` : `${a.name} riattivato`);
    });
  }

  return (
    <SettingsCard
      id="api-account"
      title="Account di servizio"
      description="L'identità con cui agisce una chiave: non ha password, non fa login e non approva mai nulla. Disattivarlo ferma tutte le sue chiavi."
      action={
        <Button className="h-11 md:h-8" onClick={() => setDlg({ kind: "new" })} disabled={!hydrated} data-hydrated={hydrated}>
          <Plus aria-hidden />
          Nuovo account
        </Button>
      }
    >
      {accounts.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nessun account di servizio: creane uno prima di generare una chiave.</p>
      ) : (
        <ul className="-mx-2 divide-y">
          {accounts.map((a) => (
            <li key={a.id} className={cn("flex items-center gap-3 px-2 py-3", !a.active && "text-muted-foreground")} data-testid="service-account">
              <Bot className="hidden size-5 shrink-0 sm:block" aria-hidden />
              <div className="min-w-0 flex-1">
                <p className="flex items-center gap-2 font-medium">
                  <span className="truncate">{a.name}</span>
                  {!a.active && <Badge variant="secondary">Disattivato</Badge>}
                </p>
                <p className="text-sm text-muted-foreground">
                  {a.keys} {a.keys === 1 ? "chiave" : "chiavi"} · {a.mailboxIds.length}{" "}
                  {a.mailboxIds.length === 1 ? "casella" : "caselle"} di posta
                </p>
              </div>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" className="size-11 shrink-0 md:size-8" aria-label={`Azioni per ${a.name}`} disabled={!hydrated || busy}>
                    <MoreHorizontal aria-hidden />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem className="min-h-11 md:min-h-8" onSelect={() => setDlg({ kind: "rename", account: a })}>
                    <Pencil aria-hidden /> Rinomina
                  </DropdownMenuItem>
                  <DropdownMenuItem className="min-h-11 md:min-h-8" onSelect={() => setDlg({ kind: "mail", account: a })}>
                    <Mail aria-hidden /> Caselle di posta
                  </DropdownMenuItem>
                  <DropdownMenuItem className="min-h-11 md:min-h-8" variant={a.active ? "destructive" : "default"} onSelect={() => toggleActive(a)}>
                    {a.active ? <PowerOff aria-hidden /> : <Power aria-hidden />}
                    {a.active ? "Disattiva" : "Riattiva"}
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </li>
          ))}
        </ul>
      )}

      <NameDialog dlg={dlg} onClose={() => setDlg(null)} />
      <MailDialog dlg={dlg} mailboxes={mailboxes} onClose={() => setDlg(null)} />
    </SettingsCard>
  );
}

function NameDialog({ dlg, onClose }: { dlg: Dlg; onClose: () => void }) {
  const open = dlg?.kind === "new" || dlg?.kind === "rename";
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        {open && <NameForm key={dlg.kind === "rename" ? dlg.account.id : "new"} dlg={dlg} onClose={onClose} />}
      </DialogContent>
    </Dialog>
  );
}

function NameForm({ dlg, onClose }: { dlg: NonNullable<Dlg>; onClose: () => void }) {
  const rename = dlg.kind === "rename" ? dlg.account : null;
  const [name, setName] = useState(rename?.name ?? "");
  const [error, setError] = useState<string | null>(null);
  const [busy, start] = useTransition();

  function submit(e: React.FormEvent) {
    e.preventDefault();
    start(async () => {
      const r = rename ? await renameServiceAccountAction(rename.id, { name }) : await createServiceAccountAction({ name });
      if (!r.ok) {
        setError(r.error);
        return;
      }
      toast.success(rename ? "Account rinominato" : "Account di servizio creato");
      onClose();
    });
  }

  return (
    <form onSubmit={submit} className="grid gap-4">
      <DialogHeader>
        <DialogTitle>{rename ? "Rinomina account" : "Nuovo account di servizio"}</DialogTitle>
        <DialogDescription>Il nome compare nelle azioni dell&apos;agente (note, attività, modifiche).</DialogDescription>
      </DialogHeader>
      <FormField label="Nome">
        {(id) => <Input id={id} className={CONTROL} value={name} onChange={(e) => setName(e.target.value)} maxLength={80} autoFocus required />}
      </FormField>
      <FormError error={error} />
      <DialogFooter>
        <DialogClose asChild>
          <Button type="button" variant="outline" className="h-11 md:h-8" disabled={busy}>
            Annulla
          </Button>
        </DialogClose>
        <Button type="submit" className="h-11 md:h-8" disabled={busy || !name.trim()}>
          {busy && <Loader2 className="animate-spin" aria-hidden />}
          {rename ? "Salva" : "Crea account"}
        </Button>
      </DialogFooter>
    </form>
  );
}

/**
 * One checkbox per mailbox, each calling the existing mailbox access service (`mail_account_access`):
 * the Posta editor lists people only, service accounts are left out of it on purpose.
 */
function MailDialog({ dlg, mailboxes, onClose }: { dlg: Dlg; mailboxes: MailboxView[]; onClose: () => void }) {
  const account = dlg?.kind === "mail" ? dlg.account : null;
  const [granted, setGranted] = useState<string[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const current = granted ?? account?.mailboxIds ?? [];

  function change(mailboxId: string, allowed: boolean) {
    if (!account) return;
    start(async () => {
      const r = await setServiceMailAccessAction(account.id, mailboxId, allowed);
      if (!r.ok) {
        setError(r.error);
        return;
      }
      setError(null);
      setGranted(allowed ? [...current, mailboxId] : current.filter((m) => m !== mailboxId));
    });
  }

  return (
    <Dialog
      open={account !== null}
      onOpenChange={(o) => {
        if (!o) {
          setGranted(null);
          setError(null);
          onClose();
        }
      }}
    >
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Caselle di posta di {account?.name}</DialogTitle>
          <DialogDescription>
            Servono insieme agli scope «mail:*» della chiave: vale il più stretto dei due. Ogni modifica è subito attiva.
          </DialogDescription>
        </DialogHeader>
        {mailboxes.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nessuna casella configurata in Posta.</p>
        ) : (
          <div className="grid">
            {mailboxes.map((m) => (
              <CheckRow
                key={m.id}
                label={m.name}
                hint={m.email}
                checked={current.includes(m.id)}
                disabled={busy}
                onChange={(v) => change(m.id, v)}
              />
            ))}
          </div>
        )}
        <FormError error={error} />
        <DialogFooter>
          <DialogClose asChild>
            <Button type="button" className="h-11 md:h-8">
              Chiudi
            </Button>
          </DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
