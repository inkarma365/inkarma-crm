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
import { useLocale, useT } from "@/i18n/client";
import common from "@/i18n/messages/common";
import shellCalendar from "@/i18n/messages/shell-calendar";
import { formatDate, formatTime } from "@/lib/format";
import type { GoogleCalendarStatus } from "@/server/google-calendar/links";

const CONNECT_URL = "/api/google-calendar/connect";

/** The `?google=errore&motivo=…` codes the connect and callback routes set (see the notice catalog). */
const NOTICE_CODES = ["annullato", "sessione", "scope_mancante", "scambio_fallito", "email_mancante", "non_configurato"] as const;
type NoticeCode = (typeof NOTICE_CODES)[number];

const NONE = "none";
const toValue = (m: number | null) => (m === null ? NONE : String(m));
const fromValue = (v: string) => (v === NONE ? null : Number(v));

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
  const t = useT(shellCalendar);
  const tc = useT(common);
  const locale = useLocale();
  const hydrated = useHydrated();
  const [pending, start] = useTransition();
  const [confirm, setConfirm] = useState(false);
  const [timed, setTimed] = useState<number | null>(status?.timedReminderMin ?? null);
  const [allDay, setAllDay] = useState<number | null>(status?.allDayReminderMin ?? null);
  const [syncMsg, setSyncMsg] = useState("");
  const busy = pending || !hydrated;

  /** "alle 10:42" today, "il 07/12/2026 alle 10:42" otherwise (Europe/Rome). */
  const lastUpdate = (d: Date | string) => {
    const time = formatTime(d, locale);
    return formatDate(d, locale) === formatDate(new Date(), locale)
      ? t("google.lastUpdateToday", { time })
      : t("google.lastUpdateDay", { date: formatDate(d, locale), time });
  };

  /** Labels of the stored reminder minutes (the choices themselves come from the server). */
  const timedLabel = (min: number | null): string => {
    switch (min) {
      case null: return t("reminder.none");
      case 10: return t("reminder.timed10");
      case 30: return t("reminder.timed30");
      case 60: return t("reminder.timed60");
      case 120: return t("reminder.timed120");
      case 1440: return t("reminder.timed1440");
      default: return t("reminder.timedMinutes", { min: String(min) });
    }
  };

  const allDayLabel = (min: number | null): string => {
    switch (min) {
      case null: return t("reminder.none");
      case 900: return t("reminder.allDay900");
      case 360: return t("reminder.allDay360");
      case 2340: return t("reminder.allDay2340");
      default: return t("reminder.allDayMinutes", { min: String(min) });
    }
  };

  const notice =
    google === "collegato" ? (
      <p role="status" className="flex gap-2 rounded-lg border border-emerald-600/30 bg-emerald-600/10 p-3 text-sm text-emerald-800 dark:text-emerald-300">
        <CircleCheck className="mt-0.5 size-4 shrink-0" aria-hidden />
        {t("google.connected")}
      </p>
    ) : google === "errore" ? (
      <p role="alert" className="flex gap-2 rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive">
        <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
        {motivo && (NOTICE_CODES as readonly string[]).includes(motivo)
          ? t(`google.notice.${motivo as NoticeCode}`)
          : t("google.genericFailure")}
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
      toast.success(t("google.remindersSaved"), { description: t("google.remindersHint") });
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
        setSyncMsg(t("google.syncDone"));
        toast.success(t("google.syncDoneToast"));
      } else if (r.status?.status === "revoked") {
        setSyncMsg(t("google.revokedMessage"));
        toast.error(t("google.revokedMessage"));
      } else {
        const m = r.status?.lastError ?? t("google.syncFailed");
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
      toast.success(t("google.disconnected"), { description: t("google.disconnectedDescription") });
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
              {t("google.intro")}
            </p>
            <Button asChild className="h-11 md:h-9">
              <a href={CONNECT_URL}>{t("google.connect")}</a>
            </Button>
          </>
        ) : (
          <p className="text-sm text-muted-foreground">{t("google.notConfigured")}</p>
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
          <dt className="font-medium">{t("google.account")}</dt>
          <dd className="text-muted-foreground">{status.googleEmail}</dd>
        </div>
        <div>
          <dt className="font-medium">{t("google.status")}</dt>
          <dd className="text-muted-foreground">
            {revoked ? (
              <span className="text-destructive">{t("google.revoked")}</span>
            ) : status.status === "error" ? (
              <span className="text-destructive">{t("google.error", { error: status.lastError ?? t("google.errorFallback") })}</span>
            ) : status.lastSyncAt ? (
              t("google.synced", { when: lastUpdate(status.lastSyncAt) })
            ) : (
              t("google.waitingFirst")
            )}
          </dd>
        </div>
      </dl>

      {revoked ? (
        configured && (
          <Button asChild className="h-11 md:h-9">
            <a href={CONNECT_URL}>{t("google.reconnect")}</a>
          </Button>
        )
      ) : (
        <div className="grid gap-4">
          <ReminderSelect
            label={t("google.timedReminder")}
            value={timed}
            choices={timedChoices}
            labelOf={timedLabel}
            disabled={busy}
            onChange={(m) => saveReminders({ timedReminderMin: m, allDayReminderMin: allDay })}
          />
          <ReminderSelect
            label={t("google.allDayReminder")}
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
            {t("google.sync")}
          </Button>
        )}
        <Button type="button" variant="ghost" className="h-11 text-muted-foreground md:h-9" onClick={() => setConfirm(true)} disabled={busy}>
          <Unplug aria-hidden />
          {t("google.disconnect")}
        </Button>
      </div>
      <p role="status" className={syncMsg ? "text-sm text-muted-foreground" : "sr-only"}>
        {syncMsg}
      </p>

      <IcsHint />

      <AlertDialog open={confirm} onOpenChange={(o) => !pending && setConfirm(o)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("google.disconnectTitle")}</AlertDialogTitle>
            <AlertDialogDescription>{t("google.disconnectDescription")}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="h-11 md:h-9" disabled={pending}>
              {tc("cancel")}
            </AlertDialogCancel>
            <Button type="button" variant="destructive" className="h-11 md:h-9" onClick={disconnect} disabled={pending}>
              {pending && <Loader2 className="animate-spin" aria-hidden />}
              {t("google.disconnectConfirm")}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

/** Seeing every appointment twice is the one trap of using both ways at once. */
function IcsHint() {
  const t = useT(shellCalendar);
  return (
    <p className="flex gap-2 text-sm text-muted-foreground">
      <TriangleAlert className="mt-0.5 size-4 shrink-0 text-amber-700 dark:text-amber-400" aria-hidden />
      {t("google.icsHint")}
    </p>
  );
}
