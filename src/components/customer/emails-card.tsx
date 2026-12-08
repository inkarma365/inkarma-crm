import Link from "next/link";
import { OutcomeBadge } from "@/components/email-log/outcome-badge";
import { getDb } from "@/db/client";
import { EMAIL_LOG_KIND_LABELS } from "@/domain/email-log";
import { formatDateTime } from "@/lib/format";
import { listEmails } from "@/server/email-log";

/** «Ultime email» of a customer. Render it for administrators only. */
export async function CustomerEmailsCard({ customerId }: { customerId: string }) {
  const { rows } = listEmails(getDb(), { cliente: customerId }, 5);
  if (!rows.length) return null;
  const all = `/email?cliente=${encodeURIComponent(customerId)}`;

  return (
    <section aria-labelledby="email-titolo" className="mb-6">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <h2 id="email-titolo" className="font-semibold">
          Ultime email
        </h2>
        <Link href={all} className="inline-flex min-h-11 items-center text-sm underline underline-offset-4 md:min-h-0">
          Vedi tutte
        </Link>
      </div>
      <ul className="divide-y rounded-lg border">
        {rows.map((r) => (
          <li key={r.id}>
            <Link href={`${all}&id=${encodeURIComponent(r.id)}`} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 hover:bg-muted/60">
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium">{r.subject}</span>
                <span className="block truncate text-xs text-muted-foreground">
                  {formatDateTime(r.createdAt)} · {EMAIL_LOG_KIND_LABELS[r.kind]} · {r.to}
                </span>
              </span>
              <OutcomeBadge status={r.status} transport={r.transport} />
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
