import { MailCheck } from "lucide-react";
import type { Metadata } from "next";
import Form from "next/form";
import Link from "next/link";
import { EmailDetailBody } from "@/components/email-log/detail";
import { EmailDetailDialog } from "@/components/email-log/detail-dialog";
import { OutcomeBadge } from "@/components/email-log/outcome-badge";
import { PageHeader } from "@/components/shell/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { getDb } from "@/db/client";
import { EMAIL_LOG_KIND_LABELS, EMAIL_LOG_KINDS, EMAIL_OUTCOME_LABELS, type EmailOutcome } from "@/domain/email-log";
import { addDaysKey, romeDateKey } from "@/domain/rome-time";
import { formatDateTime } from "@/lib/format";
import { requireAdmin } from "@/lib/session";
import { cn } from "@/lib/utils";
import { emailSummary, getEmail, listEmails, parseEmailFilter } from "@/server/email-log";

export const metadata: Metadata = { title: "Email inviate · inKarma CRM" };

const FILTER_KEYS = ["stato", "tipo", "q", "cliente", "dal", "al"] as const;

const select = "h-11 w-full min-w-0 rounded-lg border border-input bg-background px-2.5 text-sm focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none md:h-9";

function href(params: Record<string, string | undefined>): string {
  const q = new URLSearchParams(Object.entries(params).filter((e): e is [string, string] => !!e[1]));
  return q.size ? `/email?${q}` : "/email";
}

const SUMMARY: { key: Exclude<EmailOutcome, "in_invio">; label: string }[] = [
  { key: "inviata", label: "Inviate" },
  { key: "errore", label: "Errori" },
  { key: "sconosciuta", label: "Sconosciute" },
  { key: "outbox", label: "Outbox (non inviate)" },
];

/** The register of the automatic emails of the CRM, administrators only. */
export default async function EmailPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireAdmin();
  const sp = await searchParams;
  const db = getDb();
  const filter = parseEmailFilter(sp);
  const current: Record<string, string | undefined> = Object.fromEntries(FILTER_KEYS.map((k) => [k, filter[k]]));
  const prima = typeof sp.prima === "string" ? sp.prima : undefined;
  const { rows, next } = listEmails(db, filter);
  const from = addDaysKey(romeDateKey(new Date()), -6);
  const summary = emailSummary(db, from);
  const open = typeof sp.id === "string" ? getEmail(db, sp.id) : null;
  const detailHref = (id: string) => href({ ...current, prima, id });
  const filtered = FILTER_KEYS.some((k) => filter[k]);

  return (
    <>
      <PageHeader title="Email inviate" description="Le email automatiche del CRM degli ultimi 12 mesi, con il testo per i primi 90 giorni (la Posta non è compresa)." />

      <section aria-label="Ultimi 7 giorni" className="mb-6">
        <h2 className="mb-2 text-sm font-medium text-muted-foreground">Ultimi 7 giorni</h2>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          {SUMMARY.map(({ key, label }) => (
            <Link
              key={key}
              href={href({ stato: key, dal: from })}
              className={cn(
                "rounded-lg border px-4 py-3 hover:bg-muted/60",
                key === "errore" && summary.errore > 0 && "border-red-600/40 bg-red-500/5",
              )}
            >
              <span className="block text-xs text-muted-foreground">{label}</span>
              <span className="block text-xl font-semibold tracking-tight">{summary[key]}</span>
            </Link>
          ))}
        </div>
      </section>

      {/* keyed on the filters: «Azzera» and the summary links refresh the fields */}
      <Form key={JSON.stringify(current)} action="/email" className="mb-6 grid items-end gap-3 sm:grid-cols-2 lg:grid-cols-[2fr_1fr_1fr_1fr_1fr_auto]">
        {filter.cliente && <input type="hidden" name="cliente" value={filter.cliente} />}
        <label className="grid gap-1 text-sm">
          Destinatario o oggetto
          <Input name="q" defaultValue={filter.q ?? ""} maxLength={200} className="h-11 md:h-9" />
        </label>
        <label className="grid gap-1 text-sm">
          Esito
          <select name="stato" defaultValue={filter.stato ?? ""} className={select}>
            <option value="">Tutti</option>
            {Object.entries(EMAIL_OUTCOME_LABELS).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label className="grid gap-1 text-sm">
          Tipo
          <select name="tipo" defaultValue={filter.tipo ?? ""} className={select}>
            <option value="">Tutti</option>
            {EMAIL_LOG_KINDS.map((k) => (
              <option key={k} value={k}>
                {EMAIL_LOG_KIND_LABELS[k]}
              </option>
            ))}
          </select>
        </label>
        <label className="grid gap-1 text-sm">
          Dal
          <Input name="dal" type="date" defaultValue={filter.dal ?? ""} className="h-11 md:h-9" />
        </label>
        <label className="grid gap-1 text-sm">
          Al
          <Input name="al" type="date" defaultValue={filter.al ?? ""} className="h-11 md:h-9" />
        </label>
        <div className="flex gap-2">
          <Button type="submit" className="h-11 md:h-9">
            Filtra
          </Button>
          {filtered && (
            <Button asChild variant="ghost" className="h-11 md:h-9">
              <Link href="/email">Azzera</Link>
            </Button>
          )}
        </div>
      </Form>

      {filter.cliente && (
        <p className="mb-3 text-sm text-muted-foreground">
          Solo le email di {rows[0]?.customerLabel ?? "questo cliente"}.
        </p>
      )}

      {rows.length === 0 ? (
        <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed px-6 py-10 text-center">
          <span className="flex size-12 items-center justify-center rounded-full bg-muted text-muted-foreground">
            <MailCheck className="size-6" aria-hidden />
          </span>
          <p className="font-medium">{filtered || prima ? "Nessuna email con questi filtri" : "Nessuna email ancora"}</p>
        </div>
      ) : (
        <>
          <ul className="divide-y rounded-lg border md:hidden" aria-label="Email">
            {rows.map((r) => (
              <li key={r.id}>
                <Link href={detailHref(r.id)} scroll={false} className="block space-y-1 px-3 py-3 active:bg-muted/60">
                  <span className="flex items-center justify-between gap-2">
                    <span className="text-xs text-muted-foreground tabular-nums">{formatDateTime(r.createdAt)}</span>
                    <OutcomeBadge status={r.status} transport={r.transport} />
                  </span>
                  <span className="block truncate text-sm font-medium">{r.subject}</span>
                  <span className="block truncate text-sm text-muted-foreground">{r.to}</span>
                  <span className="block truncate text-xs text-muted-foreground">
                    {[EMAIL_LOG_KIND_LABELS[r.kind], r.customerLabel].filter(Boolean).join(" · ")}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
          <div className="hidden overflow-hidden rounded-lg border md:block">
            <Table>
              <TableHeader>
                <TableRow className="bg-muted/40 hover:bg-muted/40">
                  <TableHead>Data e ora</TableHead>
                  <TableHead>Tipo</TableHead>
                  <TableHead>Destinatario</TableHead>
                  <TableHead>Oggetto</TableHead>
                  <TableHead>Esito</TableHead>
                  <TableHead>Cliente</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((r) => (
                  <TableRow key={r.id} className="relative">
                    <TableCell className="whitespace-nowrap tabular-nums">{formatDateTime(r.createdAt)}</TableCell>
                    <TableCell>
                      <Badge variant="secondary">{EMAIL_LOG_KIND_LABELS[r.kind]}</Badge>
                    </TableCell>
                    <TableCell className="max-w-56 truncate">{r.to}</TableCell>
                    <TableCell className="max-w-72 truncate">
                      <Link href={detailHref(r.id)} scroll={false} className="font-medium underline-offset-4 after:absolute after:inset-0 hover:underline">
                        {r.subject}
                      </Link>
                    </TableCell>
                    <TableCell>
                      <OutcomeBadge status={r.status} transport={r.transport} />
                    </TableCell>
                    <TableCell className="max-w-48 truncate text-muted-foreground">{r.customerLabel ?? "—"}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </>
      )}

      <div className="mt-4 flex flex-wrap gap-2">
        {prima && (
          <Button asChild variant="ghost" className="h-11 md:h-9">
            <Link href={href(current)}>Torna alle più recenti</Link>
          </Button>
        )}
        {next && (
          <Button asChild variant="outline" className="h-11 md:h-9">
            <Link href={href({ ...current, prima: next })}>Più vecchie</Link>
          </Button>
        )}
      </div>

      {open && (
        <EmailDetailDialog title={open.subject} description={`A ${open.to}`} closeHref={href({ ...current, prima })}>
          <EmailDetailBody email={open} />
        </EmailDetailDialog>
      )}
    </>
  );
}
