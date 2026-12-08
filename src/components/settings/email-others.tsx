"use client";

import { Card, CardContent } from "@/components/ui/card";
import { useT } from "@/i18n/client";
import shared from "@/i18n/messages/settings-shared";
import { EmailPreviewDialog } from "./email-preview-dialog";

export type OtherEmailKind = { key: string; label: string; description: string; audience: "cliente" | "team" };

/** «Altre email»: the emails whose text is fixed (sheet, sign link, shared files, team notice): preview and test only. */
export function OtherEmails({ kinds }: { kinds: OtherEmailKind[] }) {
  const t = useT(shared);
  return (
    <section aria-labelledby="other-emails-title" className="space-y-3">
      <div>
        <h2 id="other-emails-title" className="text-base font-semibold">
          {t("otherEmails.title")}
        </h2>
        <p className="text-sm text-muted-foreground">{t("otherEmails.description")}</p>
      </div>
      <Card>
        <CardContent>
          <ul className="divide-y">
            {kinds.map((k) => (
              <li key={k.key} className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0">
                <div className="min-w-0">
                  <p className="font-medium">
                    {k.label}
                    <span className="ml-2 text-xs font-normal text-muted-foreground">
                      {k.audience === "team" ? t("otherEmails.team") : t("otherEmails.customer")}
                    </span>
                  </p>
                  <p className="text-sm text-muted-foreground">{k.description}</p>
                </div>
                <EmailPreviewDialog kind={k.key} label={k.label} />
              </li>
            ))}
          </ul>
        </CardContent>
      </Card>
    </section>
  );
}
