"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";
import { updateNotificationPrefsAction } from "@/app/(app)/profilo/actions";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { useHydrated } from "@/hooks/use-hydrated";
import { useT } from "@/i18n/client";
import shellProfile from "@/i18n/messages/shell-profile";
import { HIT_44 } from "@/lib/utils";
import type { NotificationPrefs as Prefs } from "@/server/profile";

const ROWS: { key: keyof Prefs; label: "notify.push" | "notify.email"; hint: "notify.pushHint" | "notify.emailHint" }[] = [
  { key: "notifyPush", label: "notify.push", hint: "notify.pushHint" },
  { key: "notifyEmail", label: "notify.email", hint: "notify.emailHint" },
];

/** The two account-level switches (saved at once, optimistic, reverted on error). */
export function NotificationPrefs({ initial }: { initial: Prefs }) {
  const t = useT(shellProfile);
  const [prefs, setPrefs] = useState(initial);
  const [pending, startTransition] = useTransition();
  const hydrated = useHydrated(); // a tap before hydration would do nothing: disabled until then

  const change = (key: keyof Prefs, value: boolean) => {
    const before = prefs;
    setPrefs({ ...prefs, [key]: value });
    startTransition(async () => {
      const res = await updateNotificationPrefsAction({ [key]: value });
      if (res.ok) {
        setPrefs(res.prefs);
        toast.success(t("notify.saved"));
      } else {
        setPrefs(before);
        toast.error(res.error);
      }
    });
  };

  return (
    <div className="divide-y" data-hydrated={hydrated}>
      {ROWS.map((row) => (
        <div key={row.key} className="flex items-center justify-between gap-4 py-3 first:pt-0 last:pb-0">
          <div className="min-w-0">
            <Label htmlFor={`pref-${row.key}`} className="text-sm font-medium">
              {t(row.label)}
            </Label>
            <p id={`pref-${row.key}-hint`} className="mt-0.5 text-sm text-muted-foreground">
              {t(row.hint)}
            </p>
          </div>
          <Switch
            id={`pref-${row.key}`}
            aria-describedby={`pref-${row.key}-hint`}
            checked={prefs[row.key]}
            disabled={!hydrated || pending}
            onCheckedChange={(v) => change(row.key, v)}
            className={HIT_44}
          />
        </div>
      ))}
    </div>
  );
}
