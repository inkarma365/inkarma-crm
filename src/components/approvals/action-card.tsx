import { AlertTriangle, Bot } from "lucide-react";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { formatDateTime } from "@/lib/format";
import type { ActionView } from "@/server/api/approvals-view";
import { ActionButtons } from "./action-buttons";

const STATUS: Record<ActionView["status"], { label: string; variant: "default" | "secondary" | "destructive" | "outline" }> = {
  pending: { label: "Da approvare", variant: "default" },
  approved: { label: "In esecuzione", variant: "secondary" },
  done: { label: "Eseguita", variant: "secondary" },
  failed: { label: "Non riuscita", variant: "destructive" },
  rejected: { label: "Rifiutata", variant: "outline" },
  cancelled: { label: "Annullata", variant: "outline" },
  expired: { label: "Scaduta", variant: "outline" },
};

const RESULT_TEXT: Record<string, (v: string | number | boolean | null) => string | null> = {
  version: (v) => `Preventivo v${v}`,
  emailStatus: (v) => (v === "inviata" ? "Email inviata" : v === "disattivata" ? "Email di stato disattivata nelle impostazioni" : v === "errore" ? "Email non partita" : null),
  recipientsSent: (v) => `Email inviate: ${v}`,
  recipientsFailed: (v) => (v ? `Email non partite: ${v}` : null),
};

/** One request: the content, who gets it, project or customer, the key that asked, the warning, the buttons. */
export function ActionCard({ view, canDecide }: { view: ActionView; canDecide: boolean }) {
  const st = STATUS[view.status];
  const outcome = view.result ? Object.entries(view.result).map(([k, v]) => RESULT_TEXT[k]?.(v)).filter(Boolean) : [];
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
              Proposta dall&apos;agente (chiave «{view.keyName}») il {formatDateTime(view.createdAt)}
            </span>
          </p>
        </div>
        <Badge variant={st.variant} data-testid="approval-status">
          {st.label}
        </Badge>
      </div>

      {view.contactWarning && (
        <p role="alert" className="mt-3 flex items-start gap-2 rounded-md border border-amber-500/50 bg-amber-500/10 p-2 text-amber-900 dark:text-amber-200">
          <AlertTriangle aria-hidden className="mt-0.5 size-4 shrink-0" />
          <span>
            <strong>Contatto modificato via API negli ultimi 7 giorni.</strong> L&apos;email o il telefono del cliente è stato creato o cambiato da un agente: controlla che sia corretto prima di approvare.
          </span>
        </p>
      )}
      {view.senderWarning && (
        <p role="alert" data-testid="approval-sender-warning" className="mt-3 flex items-start gap-2 rounded-md border border-amber-500/50 bg-amber-500/10 p-2 text-amber-900 dark:text-amber-200">
          <AlertTriangle aria-hidden className="mt-0.5 size-4 shrink-0" />
          <span>
            <strong>Destinatario noto solo come mittente di un&apos;email ricevuta.</strong> Chiunque ci scriva può comparire tra i mittenti: verifica che l&apos;indirizzo sia davvero quello della persona giusta prima di condividere i file.
          </span>
        </p>
      )}

      <dl className="mt-3 grid gap-x-4 gap-y-2 sm:grid-cols-[8rem_1fr]">
        {view.job && (
          <>
            <dt className="text-muted-foreground">Progetto</dt>
            <dd>
              <Link href={`/progetti/${view.job.id}`} className="underline underline-offset-4">
                {view.job.code} · {view.job.title}
              </Link>
            </dd>
          </>
        )}
        {view.customer && (
          <>
            <dt className="text-muted-foreground">Cliente</dt>
            <dd>
              <Link href={`/clienti/${view.customer.id}`} className="underline underline-offset-4">
                {view.customer.name}
              </Link>
            </dd>
          </>
        )}
        <dt className="text-muted-foreground">Destinatari</dt>
        <dd data-testid="approval-recipients">
          {view.recipientInfo.length > 0 ? (
            <ul className="grid gap-0.5" data-testid="approval-recipient-list">
              {view.recipientInfo.map((r) => (
                <li key={r.address} data-testid="approval-recipient" data-source={r.source}>
                  {r.address}
                  <span className="text-muted-foreground">
                    {" · "}
                    {r.source === "customer" ? `email del cliente ${r.customerName}` : r.source === "sender" ? "mittente di un'email ricevuta" : "indirizzo non più noto"}
                  </span>
                </li>
              ))}
            </ul>
          ) : view.recipients.length > 0 ? (
            view.recipients.join(", ")
          ) : view.kind === "share.create" ? (
            "Nessuno: solo il link pubblico"
          ) : (
            "Nessun indirizzo email"
          )}
          {view.kind === "status.notify" && view.customer?.phone && <span className="block text-muted-foreground">Telefono: {view.customer.phone}</span>}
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
      {view.status === "pending" && <p className="mt-2 text-xs text-muted-foreground">Scade il {formatDateTime(view.expiresAt)} se nessuno la gestisce.</p>}
      {view.decidedAt && view.status !== "pending" && <p className="mt-2 text-xs text-muted-foreground">Gestita il {formatDateTime(view.decidedAt)}</p>}

      <div className="mt-3">
        <ActionButtons id={view.id} open={canDecide && view.status === "pending"} />
      </div>
    </li>
  );
}
