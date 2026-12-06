"use client";

import { Loader2, RefreshCw, Stethoscope, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { checkNowAction, deleteDomainAction, refreshWhoisAction } from "@/app/(app)/domini/actions";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

/** "Aggiorna dati WHOIS" and "Controlla ora": the action is awaited and the outcome shown in a toast. */
export function DomainRefreshButtons({ id, monitorEnabled }: { id: string; monitorEnabled: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState<"whois" | "check" | null>(null);
  const [, start] = useTransition();

  function run(kind: "whois" | "check") {
    setBusy(kind);
    start(async () => {
      try {
        const r = await (kind === "whois" ? refreshWhoisAction(id) : checkNowAction(id));
        if (!r.ok) toast.error(r.error);
        else if (r.warn) toast.warning(r.message);
        else toast.success(r.message);
        router.refresh();
      } catch {
        toast.error("Operazione non riuscita. Riprova tra poco.");
      } finally {
        setBusy(null);
      }
    });
  }

  return (
    <>
      <Button type="button" variant="outline" className="h-11 md:h-9" disabled={busy !== null} onClick={() => run("whois")}>
        {busy === "whois" ? <Loader2 className="animate-spin" aria-hidden /> : <RefreshCw aria-hidden />}
        Aggiorna dati WHOIS
      </Button>
      <Button
        type="button"
        variant="outline"
        className="h-11 md:h-9"
        disabled={busy !== null}
        onClick={() => run("check")}
        title={monitorEnabled ? undefined : "Il monitoraggio automatico è spento: questo è un controllo una tantum"}
      >
        {busy === "check" ? <Loader2 className="animate-spin" aria-hidden /> : <Stethoscope aria-hidden />}
        Controlla ora
      </Button>
    </>
  );
}

/** "Elimina": asks to type the domain name first. */
export function DeleteDomainButton({ id, name, displayName }: { id: string; name: string; displayName: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const matches = [name, displayName].includes(typed.trim().toLowerCase());

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!matches) return;
    start(async () => {
      const r = await deleteDomainAction(id, typed);
      if (!r.ok) {
        setError(r.error);
        return;
      }
      toast.success(r.message);
      setOpen(false);
      router.push("/domini");
    });
  }

  return (
    <AlertDialog
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (o) {
          setTyped("");
          setError(null);
        }
      }}
    >
      <AlertDialogTrigger asChild>
        <Button type="button" variant="outline" className="h-11 text-destructive md:h-9">
          <Trash2 aria-hidden />
          Elimina
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <form onSubmit={submit} className="grid gap-4">
          <AlertDialogHeader>
            <AlertDialogTitle>Eliminare {displayName}?</AlertDialogTitle>
            <AlertDialogDescription>
              Si cancellano anche lo storico dei controlli del sito. I servizi collegati restano, senza il collegamento al dominio.
              Per confermare scrivi il nome del dominio.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="grid gap-2">
            <Label htmlFor={`del-${id}`}>Nome del dominio</Label>
            <Input
              id={`del-${id}`}
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              placeholder={displayName}
              autoComplete="off"
              autoCapitalize="off"
              spellCheck={false}
              className="h-11 md:h-9"
              disabled={pending}
            />
            {error && (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel type="button" className="h-11 md:h-9" disabled={pending}>
              Annulla
            </AlertDialogCancel>
            <Button type="submit" variant="destructive" className="h-11 md:h-9" disabled={!matches || pending}>
              {pending && <Loader2 className="animate-spin" aria-hidden />}
              Elimina dominio
            </Button>
          </AlertDialogFooter>
        </form>
      </AlertDialogContent>
    </AlertDialog>
  );
}
