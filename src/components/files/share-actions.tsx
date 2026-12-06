"use client";

import { CalendarClock, Loader2, Mail, Send, Trash2, Ban } from "lucide-react";
import { useRouter } from "next/navigation";
import { useId, useState, useTransition } from "react";
import { toast } from "sonner";
import { addRecipientsAction, deleteShareAction, extendShareAction, resendShareEmailAction, revokeShareAction } from "@/app/(app)/file/actions";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { CopyLinkButton } from "./copy-link-button";
import { DEFAULT_EXPIRY, resolveExpiry, type ExpiryChoice } from "./expiry";
import { ExpiryPicker } from "./expiry-picker";
import type { ShareStatus } from "./format";
import { addRecipients, isEmail } from "./share-draft";

const BTN = "h-11 md:h-9";

/** Actions of the detail page: copy link, change expiry, add recipients, revoke, delete. */
export function ShareActions({ shareId, title, status, kind, deletesFiles }: { shareId: string; title: string; status: ShareStatus; kind: "link" | "trasferimento"; deletesFiles: boolean }) {
  const [dialog, setDialog] = useState<"expiry" | "recipients" | "revoke" | "delete" | null>(null);
  const live = status === "attivo";
  const filesGone = status === "file_eliminati";
  return (
    <div className="flex flex-wrap gap-2">
      <CopyLinkButton shareId={shareId} disabled={!live} />
      <Button type="button" variant="outline" className={BTN} disabled={filesGone} onClick={() => setDialog("expiry")}>
        <CalendarClock aria-hidden />
        Cambia scadenza
      </Button>
      <Button type="button" variant="outline" className={BTN} disabled={!live} onClick={() => setDialog("recipients")}>
        <Mail aria-hidden />
        Aggiungi destinatari
      </Button>
      <Button type="button" variant="outline" className={BTN} disabled={status === "revocato" || filesGone} onClick={() => setDialog("revoke")}>
        <Ban aria-hidden />
        Revoca
      </Button>
      <Button type="button" variant="destructive" className={BTN} onClick={() => setDialog("delete")}>
        <Trash2 aria-hidden />
        Elimina
      </Button>

      <Dialog open={dialog === "expiry"} onOpenChange={(o) => !o && setDialog(null)}>
        <DialogContent className="sm:max-w-md">{dialog === "expiry" && <ExpiryForm shareId={shareId} onClose={() => setDialog(null)} reopens={status !== "attivo"} />}</DialogContent>
      </Dialog>
      <Dialog open={dialog === "recipients"} onOpenChange={(o) => !o && setDialog(null)}>
        <DialogContent className="sm:max-w-md">{dialog === "recipients" && <RecipientsForm shareId={shareId} onClose={() => setDialog(null)} />}</DialogContent>
      </Dialog>
      <ConfirmDialog
        open={dialog === "revoke"}
        onClose={() => setDialog(null)}
        title="Revocare questo link?"
        description="Chi ha il link non potrà più scaricare. I file restano dove sono e puoi sempre creare un nuovo link."
        confirm="Revoca"
        run={() => revokeShareAction(shareId)}
        done="Link revocato"
      />
      <ConfirmDialog
        open={dialog === "delete"}
        onClose={() => setDialog(null)}
        title={`Eliminare «${title}»?`}
        description={
          kind === "trasferimento" && deletesFiles
            ? "Il link smette di funzionare, si cancella la cronologia dei download e i file del trasferimento vengono eliminati. Non si può annullare."
            : "Il link smette di funzionare e si cancella la cronologia dei download. I file nell'archivio non vengono toccati."
        }
        confirm="Elimina"
        run={() => deleteShareAction(shareId)}
        done="Condivisione eliminata"
        goTo="/file/condivisioni"
      />
    </div>
  );
}

function ConfirmDialog({
  open,
  onClose,
  title,
  description,
  confirm,
  run,
  done,
  goTo,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  description: string;
  confirm: string;
  run: () => Promise<{ ok: true } | { ok: false; error: string }>;
  done: string;
  goTo?: string;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  return (
    <AlertDialog
      open={open}
      onOpenChange={(o) => {
        if (!o && !pending) {
          setError(null);
          onClose();
        }
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel className={BTN} disabled={pending}>
            Annulla
          </AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            className={BTN}
            disabled={pending}
            onClick={(e) => {
              e.preventDefault();
              setError(null);
              start(async () => {
                const r = await run();
                if (!r.ok) return setError(r.error);
                toast.success(done);
                onClose();
                if (goTo) router.push(goTo);
              });
            }}
          >
            {pending && <Loader2 className="animate-spin" aria-hidden />}
            {confirm}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

function ExpiryForm({ shareId, onClose, reopens }: { shareId: string; onClose: () => void; reopens: boolean }) {
  const uid = useId();
  const [now] = useState(() => new Date());
  const [choice, setChoice] = useState<ExpiryChoice>({ preset: DEFAULT_EXPIRY });
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  function submit(e: React.FormEvent) {
    e.preventDefault();
    const r = resolveExpiry(choice, new Date());
    if (!r.ok) return setError(r.error);
    setError(null);
    start(async () => {
      const res = await extendShareAction(shareId, choice);
      if (!res.ok) return setError(res.error);
      toast.success("Scadenza cambiata");
      onClose();
    });
  }

  return (
    <form onSubmit={submit} noValidate className="grid gap-4">
      <DialogHeader>
        <DialogTitle>Cambia scadenza</DialogTitle>
        <DialogDescription>{reopens ? "La nuova data si conta da oggi: il link torna a funzionare." : "La nuova data si conta da oggi."}</DialogDescription>
      </DialogHeader>
      <ExpiryPicker id={`${uid}-expiry`} value={choice} onChange={setChoice} now={now} error={error ?? undefined} disabled={pending} label="Nuova scadenza" />
      <DialogFooter>
        <DialogClose asChild>
          <Button type="button" variant="outline" className={BTN} disabled={pending}>
            Annulla
          </Button>
        </DialogClose>
        <Button type="submit" className={BTN} disabled={pending}>
          {pending && <Loader2 className="animate-spin" aria-hidden />}
          Salva
        </Button>
      </DialogFooter>
    </form>
  );
}

function RecipientsForm({ shareId, onClose }: { shareId: string; onClose: () => void }) {
  const uid = useId();
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  function submit(e: React.FormEvent) {
    e.preventDefault();
    const { list, invalid } = addRecipients([], text);
    if (invalid.length > 0) return setError(`«${invalid[0]}» non è un indirizzo email valido`);
    if (list.length === 0) return setError("Scrivi almeno un indirizzo email");
    if (!list.every(isEmail)) return setError("Controlla gli indirizzi email");
    setError(null);
    start(async () => {
      const r = await addRecipientsAction(shareId, list.join(","));
      if (!r.ok) return setError(r.error);
      toast.success(list.length === 1 ? "Email in partenza" : `${list.length} email in partenza`);
      onClose();
    });
  }

  return (
    <form onSubmit={submit} noValidate className="grid gap-4">
      <DialogHeader>
        <DialogTitle>Aggiungi destinatari</DialogTitle>
        <DialogDescription>Ognuno riceve subito un&apos;email con il suo link personale.</DialogDescription>
      </DialogHeader>
      <div className="grid gap-2">
        <Label htmlFor={`${uid}-emails`}>Indirizzi email</Label>
        <Textarea
          id={`${uid}-emails`}
          rows={3}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setError(null);
          }}
          placeholder="nome@esempio.it, altro@esempio.it"
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${uid}-err` : undefined}
          disabled={pending}
          autoFocus
        />
        <p className="text-xs text-muted-foreground">Separali con una virgola, uno spazio o andando a capo.</p>
        {error && (
          <p id={`${uid}-err`} role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
      </div>
      <DialogFooter>
        <DialogClose asChild>
          <Button type="button" variant="outline" className={BTN} disabled={pending}>
            Annulla
          </Button>
        </DialogClose>
        <Button type="submit" className={BTN} disabled={pending}>
          {pending ? <Loader2 className="animate-spin" aria-hidden /> : <Send aria-hidden />}
          Invia
        </Button>
      </DialogFooter>
    </form>
  );
}

/** "Reinvia" for one recipient. */
export function ResendButton({ shareId, recipientId, email, disabled }: { shareId: string; recipientId: string; email: string; disabled?: boolean }) {
  const [pending, start] = useTransition();
  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      className="h-11 md:h-8"
      disabled={disabled || pending}
      aria-label={`Reinvia l'email a ${email}`}
      onClick={() =>
        start(async () => {
          const r = await resendShareEmailAction(shareId, recipientId);
          if (r.ok) toast.success("Email reinviata");
          else toast.error(r.error);
        })
      }
    >
      {pending ? <Loader2 className="animate-spin" aria-hidden /> : <Send aria-hidden />}
      Reinvia
    </Button>
  );
}
