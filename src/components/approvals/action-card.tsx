import { AlertTriangle, Bot } from "lucide-react";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import messages from "@/i18n/messages/approvals";
import { getLocale } from "@/i18n/server";
import { tFor, type Translator } from "@/i18n/translate";
import { formatDateTime } from "@/lib/format";
import type { ActionView } from "@/server/api/approvals-view";
import { ActionButtons } from "./action-buttons";

const STATUS_VARIANT: Record<ActionView["status"], "default" | "secondary" | "destructive" | "outline"> = {
  pending: "default",
  approved: "secondary",
  done: "secondary",
  failed: "destructive",
  rejected: "outline",
  cancelled: "outline",
  expired: "outline",
};

type Value = string | number | boolean | null;

const resultText = (t: Translator<typeof messages.it>): Record<string, (v: Value) => string | null> => ({
  version: (v) => t("result.quote", { version: String(v) }),
  emailStatus: (v) => (v === "inviata" ? t("result.emailSent") : v === "disattivata" ? t("result.emailOff") : v === "errore" ? t("result.emailNotSent") : null),
  recipientsSent: (v) => t("result.recipientsSent", { total: String(v) }),
  recipientsFailed: (v) => (v ? t("result.recipientsFailed", { total: String(v) }) : null),
});

/** One request: the content, who gets it, project or customer, the key that asked, the warning, the buttons. */
export async function ActionCard({ view, canDecide }: { view: ActionView; canDecide: boolean }) {
  const locale = await getLocale();
  const t = tFor(messages, locale);
  const texts = resultText(t);
  const outcome = view.result ? Object.entries(view.result).map(([k, v]) => texts[k]?.(v)).filter(Boolean) : [];
  return (
    <li className="rounded-xl border bg-card p-4 text-sm" data-testid="approval" data-kind={view.kind} data-status={view.status}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="font-semibold">
            <Link href={`/approvazioni/${view.id}`} className="underline-offset-4 hover:underline">
              {view.kindLabel}
            </Link>
          </h2>
          <p className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground">
            <Bot aria-hidden className="size-3.5" />
            <span>
              {t("card.proposed", { key: view.keyName, date: formatDateTime(view.createdAt, locale) })}
            </span>
          </p>
        </div>
        <Badge variant={STATUS_VARIANT[view.status]} data-testid="approval-status">
          {t(`status.${view.status}`)}
        </Badge>
      </div>

      {view.contactWarning && (
        <p role="alert" className="mt-3 flex items-start gap-2 rounded-md border border-amber-500/50 bg-amber-500/10 p-2 text-amber-900 dark:text-amber-200">
          <AlertTriangle aria-hidden className="mt-0.5 size-4 shrink-0" />
          <span>
            <strong>{t("card.contactWarningTitle")}</strong> {t("card.contactWarningText")}
          </span>
        </p>
      )}
      {view.senderWarning && (
        <p role="alert" data-testid="approval-sender-warning" className="mt-3 flex items-start gap-2 rounded-md border border-amber-500/50 bg-amber-500/10 p-2 text-amber-900 dark:text-amber-200">
          <AlertTriangle aria-hidden className="mt-0.5 size-4 shrink-0" />
          <span>
            <strong>{t("card.senderWarningTitle")}</strong> {t("card.senderWarningText")}
          </span>
        </p>
      )}

      <dl className="mt-3 grid gap-x-4 gap-y-2 sm:grid-cols-[8rem_1fr]">
        {view.job && (
          <>
            <dt className="text-muted-foreground">{t("card.project")}</dt>
            <dd>
              <Link href={`/progetti/${view.job.id}`} className="underline underline-offset-4">
                {view.job.code} · {view.job.title}
              </Link>
            </dd>
          </>
        )}
        {view.customer && (
          <>
            <dt className="text-muted-foreground">{t("card.customer")}</dt>
            <dd>
              <Link href={`/clienti/${view.customer.id}`} className="underline underline-offset-4">
                {view.customer.name}
              </Link>
            </dd>
          </>
        )}
        <dt className="text-muted-foreground">{t("card.recipients")}</dt>
        <dd data-testid="approval-recipients">
          {view.recipientInfo.length > 0 ? (
            <ul className="grid gap-0.5" data-testid="approval-recipient-list">
              {view.recipientInfo.map((r) => (
                <li key={r.address} data-testid="approval-recipient" data-source={r.source}>
                  {r.address}
                  <span className="text-muted-foreground">
                    {" · "}
                    {r.source === "customer" ? t("card.sourceCustomer", { name: r.customerName ?? "" }) : r.source === "sender" ? t("card.sourceSender") : t("card.sourceUnknown")}
                  </span>
                </li>
              ))}
            </ul>
          ) : view.recipients.length > 0 ? (
            view.recipients.join(", ")
          ) : view.kind === "share.create" ? (
            t("card.publicOnly")
          ) : (
            t("card.noEmail")
          )}
          {view.kind === "status.notify" && view.customer?.phone && <span className="block text-muted-foreground">{t("card.phone", { phone: view.customer.phone })}</span>}
        </dd>
        {view.preview.map((p) => (
          <div key={p.label} className="contents">
            <dt className="text-muted-foreground">{p.label}</dt>
            <dd className="break-words whitespace-pre-wrap">{p.value}</dd>
          </div>
        ))}
      </dl>

      {view.status === "failed" && view.error && (
        <p role="alert" className="mt-3 text-destructive" data-testid="approval-error">
          {view.error}
        </p>
      )}
      {(view.status === "done" || view.status === "failed") && outcome.length > 0 && <p className="mt-2 text-xs text-muted-foreground">{outcome.join(" · ")}</p>}
      {view.status === "pending" && <p className="mt-2 text-xs text-muted-foreground">{t("card.expires", { date: formatDateTime(view.expiresAt, locale) })}</p>}
      {view.decidedAt && view.status !== "pending" && <p className="mt-2 text-xs text-muted-foreground">{t("card.decided", { date: formatDateTime(view.decidedAt, locale) })}</p>}

      <div className="mt-3">
        <ActionButtons id={view.id} open={canDecide && view.status === "pending"} />
      </div>
    </li>
  );
}
