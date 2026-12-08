"use client";

import { useId } from "react";
import { Stamp } from "@/components/mail/primitives";
import { Input } from "@/components/ui/input";
import { useT } from "@/i18n/client";
import messages from "@/i18n/messages/mailset-ai-assistant";
import { MAILBOX_COLORS, defaultMonogram, mailboxColor } from "@/domain/mail/colors";
import type { MailboxColor } from "@/domain/mail/types";
import { CONTROL, FormField } from "./fields";
import { cn } from "@/lib/utils";

/**
 * The mailbox's identity: its colour (a radio group named after the colours) and the one or two
 * letters on the stamp, with the stamp as it will look.
 */
export function StampPicker({
  name,
  color,
  monogram,
  onColor,
  onMonogram,
}: {
  name: string;
  color: MailboxColor;
  /** "" = the initials of the name. */
  monogram: string;
  onColor: (color: MailboxColor) => void;
  onMonogram: (monogram: string) => void;
}) {
  const t = useT(messages);
  const group = useId();
  const shown = monogram.trim() || defaultMonogram(name);
  return (
    <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_9rem]">
      <fieldset className="min-w-0">
        <legend className="mb-1.5 text-sm font-medium">{t("stamp.colorLegend")}</legend>
        <div className="flex flex-wrap gap-1">
          {MAILBOX_COLORS.map((c) => (
            <label key={c.key} className="relative cursor-pointer" title={t(`stamp.color.${c.key}`)}>
              <input
                type="radio"
                name={group}
                value={c.key}
                checked={color === c.key}
                onChange={() => onColor(c.key)}
                className="peer sr-only"
              />
              <span
                className={cn(
                  "grid size-11 place-items-center rounded-lg border border-transparent peer-focus-visible:ring-3 peer-focus-visible:ring-ring/60",
                  color === c.key && "border-foreground/50 bg-muted",
                )}
              >
                <Stamp color={c.key} monogram={shown} name={t(`stamp.color.${c.key}`)} size="md" decorative />
              </span>
              <span className="sr-only">{t(`stamp.color.${c.key}`)}</span>
            </label>
          ))}
        </div>
        <p className="mt-1.5 text-xs text-muted-foreground">
          {t("stamp.chosen", { color: t(`stamp.color.${mailboxColor(color).key}`) })}
        </p>
      </fieldset>
      <div className="flex items-end gap-3 sm:items-start">
        <Stamp color={color} monogram={shown} name={name || t("stamp.newName")} size="lg" decorative className="mt-1 sm:mt-6" />
        <FormField label={t("stamp.monogram")} className="w-20">
          {(id) => (
            <Input id={id} className={CONTROL} maxLength={2} value={monogram} placeholder={defaultMonogram(name)} onChange={(e) => onMonogram(e.target.value)} />
          )}
        </FormField>
      </div>
    </div>
  );
}
