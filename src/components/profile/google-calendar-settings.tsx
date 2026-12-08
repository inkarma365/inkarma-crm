"use client";

import { CircleCheck, Loader2, RefreshCw, TriangleAlert, Unplug } from "lucide-react";
import { useId, useState, useTransition } from "react";
import { toast } from "sonner";
import {
  disconnectGoogleCalendarAction,
  syncGoogleCalendarNowAction,
  updateGoogleRemindersAction,
} from "@/app/(app)/profilo/actions";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useHydrated } from "@/hooks/use-hydrated";
import { formatDate, formatTime } from "@/lib/format";
import type { GoogleCalendarStatus } from "@/server/google-calendar/links";

const CONNECT_URL = "/api/google-calendar/connect";

/** Short codes of `?google=errore&motivo=…` (set by the connect and callback routes) → sentence. */
const MOTIVI: Record<string, string> = {
  annullato: "Collegamento annullato: non è stato collegato nessun account. Puoi riprovare quando vuoi.",
  sessione: "Il collegamento è scaduto o non è valido (la richiesta dura 10 minuti). Riprova da «Collega Google Calendar».",
  scope_mancante:
    "Non hai dato il permesso al calendario: riprova e lascia la spunta su Google Calendar.",
  scambio_fallito: "Google non ha completato il collegamento. Riprova tra poco; se succede ancora, avvisa l'amministratore.",
  email_mancante: "Google non ha comunicato l'indirizzo email dell'account. Riprova scegliendo l'account e concedendo l'accesso all'email.",
  non_configurato: "Google Calendar non è configurato su questo CRM: chiedi all'amministratore.",
};
const MOTIVO_GENERICO = "Collegamento non riuscito. Riprova tra poco.";

/** Italian labels of the stored reminder minutes (the choices themselves come from the server). */
function timedLabel(min: number | null): string {
  switch (min) {
    case null: return "Nessuno";
    case 10: return "10 minuti prima";
    case 30: return "30 minuti prima";
    case 60: return "1 ora prima";
    case 120: return "2 ore prima";
    case 1440: return "1 giorno prima";
    default: return `${min} minuti prima`;
  }
}

function allDayLabel(min: number | null): string {
  switch (min) {
    case null: return "Nessuno";
    case 900: return "Alle 9 del giorno prima";
    case 360: return "Alle 18 del giorno prima";
    case 2340: return "2 giorni prima alle 9";
    default: return `${min} minuti prima della mezzanotte`;
  }
}

const NONE = "none";
const toValue = (m: number | null) => (m === null ? NONE : String(m));
const fromValue = (v: string) => (v === NONE ? null : Number(v));

/** "alle 10:42" today, "il 07/12/2026 alle 10:42" otherwise (Europe/Rome). */
function lastUpdate(d: Date | string, now = new Date()): string {
  return formatDate(d) === formatDate(now) ? `alle ${formatTime(d)}` : `il ${formatDate(d)} alle ${formatTime(d)}`;
}

function ReminderSelect({
  label,
  value,
  choices,
  labelOf,
  disabled,
  onChange,
}: {
  label: string;
  value: number | null;
  choices: readonly (number | null)[];
  labelOf: (m: number | null) => string;
  disabled: boolean;
  onChange: (m: number | null) => void;
}) {
  const id = useId();
  const options = choices.includes(value) ? choices : [...choices, value];
  return (
    <div className="grid gap-1.5">
      <Label htmlFor={id} className="text-sm font-medium">
        {label}
      </Label>
      <Select value={toValue(value)} onValueChange={(v) => onChange(fromValue(v))} disabled={disabled}>
        <SelectTrigger id={id} className="h-11! w-full sm:max-w-xs md:h-9!">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {options.map((m) => (
            <SelectItem key={toValue(m)} value={toValue(m)}>
              {labelOf(m)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

/**
 * Body of the "Google Calendar" profile section: connect / status / reminders / sync now /
 * disconnect. `status` null = not connected. The result of `?google=…` (back from the OAuth
 * round-trip) is shown inline. No card or heading of its own: /profilo wraps it in its `Section`.
 */
export function GoogleCalendarSettings({
  status,
  configured,
  google,
  motivo,
  timedChoices,
  allDayChoices,
}: {
  status: GoogleCalendarStatus | null;
  configured: boolean;
  google?: string;
  motivo?: string;
  timedChoices: readonly (number | null)[];
  allDayChoices: readonly (number | null)[];
}) {
  const hydrated = useHydrated();
  const [pending, start] = useTransition();
  const [confirm, setConfirm] = useState(false);
  const [timed, setTimed] = useState<number | null>(status?.timedReminderMin ?? null);
  const [allDay, setAllDay] = useState<number | null>(status?.allDayReminderMin ?? null);
  const [syncMsg, setSyncMsg] = useState("");
  const busy = pending || !hydrated;

  const notice =
    google === "collegato" ? (
      <p role="status" className="flex gap-2 rounded-lg border border-emerald-600/30 bg-emerald-600/10 p-3 text-sm text-emerald-800 dark:text-emerald-300">
        <CircleCheck className="mt-0.5 size-4 shrink-0" aria-hidden />
        Google Calendar collegato. Gli appuntamenti arrivano nel calendario «inKarma CRM» entro un paio di minuti.
      </p>
    ) : google === "errore" ? (
      <p role="alert" className="flex gap-2 rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive">
        <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
        {(motivo && MOTIVI[motivo]) || MOTIVO_GENERICO}
      </p>
    ) : null;

  function saveReminders(next: { timedReminderMin: number | null; allDayReminderMin: number | null }) {
    const before = { timedReminderMin: timed, allDayReminderMin: allDay };
    setTimed(next.timedReminderMin);
    setAllDay(next.allDayReminderMin);
    start(async () => {
      const r = await updateGoogleRemindersAction(next);
      if (!r.ok) {
        setTimed(before.timedReminderMin);
        setAllDay(before.allDayReminderMin);
        return void toast.error(r.error);
      }
      toast.success("Promemoria salvati", { description: "Gli appuntamenti si aggiornano su Google entro un paio di minuti." });
    });
  }

  function syncNow() {
    setSyncMsg("");
    start(async () => {
      const r = await syncGoogleCalendarNowAction();
      if (!r.ok) {
        setSyncMsg(r.error);
        return void toast.error(r.error);
      }
      if (r.status?.status === "active") {
        setSyncMsg("Sincronizzazione completata.");
        toast.success("Sincronizzazione completata");
      } else if (r.status?.status === "revoked") {
        setSyncMsg("Google ha scollegato il CRM: ricollega l'account.");
        toast.error("Google ha scollegato il CRM: ricollega l'account.");
      } else {
        const m = r.status?.lastError ?? "Sincronizzazione non riuscita.";
        setSyncMsg(m);
        toast.error(m);
      }
    });
  }

  function disconnect() {
    start(async () => {
      const r = await disconnectGoogleCalendarAction();
      setConfirm(false);
      if (!r.ok) return void toast.error(r.error);
      toast.success("Google Calendar scollegato", { description: "Il calendario «inKarma CRM» è stato rimosso dall'account Google." });
    });
  }

  // Not connected
  if (!status) {
    return (
      <div data-hydrated={hydrated} className="space-y-4">
        {notice}
        {configured ? (
          <>
            <p className="text-sm text-muted-foreground">
              Collega l&apos;account Google che usi sul telefono: il CRM crea un calendario «inKarma CRM» con i tuoi appuntamenti e i
              promemoria. Se sposti o crei un evento in quel calendario, la modifica torna nel CRM.
            </p>
            <Button asChild className="h-11 md:h-9">
              <a href={CONNECT_URL}>Collega Google Calendar</a>
            </Button>
          </>
        ) : (
          <p className="text-sm text-muted-foreground">Non configurato: chiedi all&apos;amministratore.</p>
        )}
        <IcsHint />
      </div>
    );
  }

  const revoked = status.status === "revoked";
  return (
    <div data-hydrated={hydrated} className="space-y-4">
      {notice}
      <dl className="grid gap-3 text-sm">
        <div>
          <dt className="font-medium">Account</dt>
          <dd className="text-muted-foreground">{status.googleEmail}</dd>
        </div>
        <div>
          <dt className="font-medium">Stato</dt>
          <dd className="text-muted-foreground">
            {revoked ? (
              <span className="text-destructive">Scollegato da Google: ricollega</span>
            ) : status.status === "error" ? (
              <span className="text-destructive">Errore: {status.lastError ?? "sincronizzazione non riuscita"}</span>
            ) : status.lastSyncAt ? (
              `Sincronizzato · ultimo aggiornamento ${lastUpdate(status.lastSyncAt)}`
            ) : (
              "In attesa della prima sincronizzazione"
            )}
          </dd>
        </div>
      </dl>

      {revoked ? (
        configured && (
          <Button asChild className="h-11 md:h-9">
            <a href={CONNECT_URL}>Ricollega</a>
          </Button>
        )
      ) : (
        <div className="grid gap-4">
          <ReminderSelect
            label="Promemoria per gli appuntamenti"
            value={timed}
            choices={timedChoices}
            labelOf={timedLabel}
            disabled={busy}
            onChange={(m) => saveReminders({ timedReminderMin: m, allDayReminderMin: allDay })}
          />
          <ReminderSelect
            label="Promemoria per le scadenze di tutto il giorno"
            value={allDay}
            choices={allDayChoices}
            labelOf={allDayLabel}
            disabled={busy}
            onChange={(m) => saveReminders({ timedReminderMin: timed, allDayReminderMin: m })}
          />
        </div>
      )}

      <div className="flex flex-wrap gap-2">
        {!revoked && (
          <Button type="button" variant="outline" className="h-11 md:h-9" onClick={syncNow} disabled={busy || !configured}>
            {pending ? <Loader2 className="animate-spin" aria-hidden /> : <RefreshCw aria-hidden />}
            Sincronizza ora
          </Button>
        )}
        <Button type="button" variant="ghost" className="h-11 text-muted-foreground md:h-9" onClick={() => setConfirm(true)} disabled={busy}>
          <Unplug aria-hidden />
          Scollega
        </Button>
      </div>
      <p role="status" className={syncMsg ? "text-sm text-muted-foreground" : "sr-only"}>
        {syncMsg}
      </p>

      <IcsHint />

      <AlertDialog open={confirm} onOpenChange={(o) => !pending && setConfirm(o)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Scollegare Google Calendar?</AlertDialogTitle>
            <AlertDialogDescription>
              Il calendario «inKarma CRM» verrà rimosso dall&apos;account Google, con tutti i suoi eventi. Gli appuntamenti nel CRM restano
              dove sono.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="h-11 md:h-9" disabled={pending}>
              Annulla
            </AlertDialogCancel>
            <Button type="button" variant="destructive" className="h-11 md:h-9" onClick={disconnect} disabled={pending}>
              {pending && <Loader2 className="animate-spin" aria-hidden />}
              Scollega Google
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

/** Seeing every appointment twice is the one trap of using both ways at once. */
function IcsHint() {
  return (
    <p className="flex gap-2 text-sm text-muted-foreground">
      <TriangleAlert className="mt-0.5 size-4 shrink-0 text-amber-700 dark:text-amber-400" aria-hidden />
      Se avevi aggiunto a Google il link del calendario qui sotto, rimuovilo per non vedere gli appuntamenti due volte.
    </p>
  );
}
