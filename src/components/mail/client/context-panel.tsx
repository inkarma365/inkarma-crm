"use client";

/** Who wrote, as the CRM knows them: customer, open projects, domains and renewals, recent emails. */
import Link from "next/link";
import { useEffect, useState } from "react";
import { CustomerForm } from "@/components/customer/customer-edit-dialog";
import { MailTime } from "@/components/mail/primitives";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useFormat, useT } from "@/i18n/client";
import labels from "@/i18n/messages/labels";
import mailClient from "@/i18n/messages/mail-client";
import type { MessagePage } from "@/server/mail/queries";
import { rowKey, type Row } from "./list-state";
import type { ThreadData } from "./use-thread";

/** The last conversations with this sender, the open one excluded. */
export function useRecentFrom(address: string | null, accountId: string, threadId: string): Row[] {
  const [found, setFound] = useState<{ address: string; items: Row[] } | null>(null);
  useEffect(() => {
    if (!address) return;
    const abort = new AbortController();
    const query = new URLSearchParams({ q: `da:${address}`, limite: "6" });
    fetch(`/api/posta/messaggi?${query}`, { cache: "no-store", signal: abort.signal })
      .then((res) => (res.ok ? (res.json() as Promise<MessagePage>) : null))
      .then((page) => page && setFound({ address, items: page.items }))
      .catch(() => {}); // a missing section, not an error to show
    return () => abort.abort();
  }, [address]);
  if (!found || found.address !== address) return [];
  return found.items.filter((r) => rowKey(r) !== `${accountId}:${threadId}`).slice(0, 5);
}

const LINK = "rounded underline-offset-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring";

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-1.5">
      <h3 className="text-xs font-medium text-muted-foreground">{title}</h3>
      {children}
    </section>
  );
}

export function ContextPanel({
  customer,
  address,
  recent,
  now,
}: {
  customer: ThreadData["customer"];
  address: string | null;
  recent: Row[];
  now: number;
}) {
  const t = useT(mailClient);
  const tl = useT(labels);
  const fmt = useFormat();
  const [creating, setCreating] = useState(false);
  return (
    <div className="space-y-5 text-sm">
      {customer ? (
        <>
          <Section title={customer.match === "dominio" ? t("context.customerSameDomain") : t("context.customer")}>
            <p className="font-medium">
              <Link href={customer.customer.href} className={LINK}>
                {customer.customer.companyName || customer.customer.name}
              </Link>
            </p>
            {customer.customer.companyName && <p className="text-muted-foreground">{customer.customer.name}</p>}
            {customer.customer.phone && (
              <p>
                <a href={`tel:${customer.customer.phone.replace(/\s/g, "")}`} className={LINK}>
                  {customer.customer.phone}
                </a>
              </p>
            )}
          </Section>
          <Section title={t("context.openProjects")}>
            {customer.projects.length === 0 ? (
              <p className="text-muted-foreground">{t("context.noOpenProjects")}</p>
            ) : (
              <ul className="space-y-1.5">
                {customer.projects.map((p) => (
                  <li key={p.id}>
                    <Link href={p.href} className={LINK}>
                      {p.title || p.code}
                    </Link>
                    <span className="block text-xs text-muted-foreground">
                      {p.code} · {tl(`status.${p.status}`)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Section>
          {(customer.domains.length > 0 || customer.renewals.length > 0) && (
            <Section title={t("context.domainsRenewals")}>
              <ul className="space-y-1">
                {customer.domains.map((d) => (
                  <li key={d.id} className="flex justify-between gap-2">
                    <span className="truncate">{d.name}</span>
                    {d.expiresOn && <span className="shrink-0 text-xs text-muted-foreground">{t("context.expiresOn", { date: fmt.date(`${d.expiresOn}T12:00:00Z`) })}</span>}
                  </li>
                ))}
                {customer.renewals.map((r) => (
                  <li key={`${r.kind}:${r.id}`} className="flex justify-between gap-2">
                    <span className="truncate">{t("context.renewal", { name: r.name })}</span>
                    <span className="shrink-0 text-xs text-muted-foreground">
                      {r.days < 0 ? t("context.expired") : r.days === 0 ? t("context.today") : t("context.inDays", { days: r.days })}
                    </span>
                  </li>
                ))}
              </ul>
            </Section>
          )}
        </>
      ) : (
        <Section title={t("context.customer")}>
          <p className="text-muted-foreground">{address ? t("context.notYourCustomer") : t("context.noSender")}</p>
          {address && (
            <>
              <p className="text-xs break-all">{address}</p>
              <Button variant="outline" size="sm" onClick={() => setCreating(true)}>
                {t("context.createCustomer")}
              </Button>
            </>
          )}
        </Section>
      )}

      <Section title={t("context.newProject")}>
        <Link href="/progetti/nuovo" className={LINK}>
          {t("context.createProject")}
        </Link>
      </Section>

      {recent.length > 0 && (
        <Section title={t("context.otherEmails")}>
          <ul className="space-y-1.5">
            {recent.map((row) => (
              <li key={rowKey(row)} className="flex items-baseline justify-between gap-2">
                <Link href={`/posta/casella/${row.accountId}/${row.folderId}?m=${row.id}`} className={`min-w-0 truncate ${LINK}`}>
                  {row.subject || t("noSubject")}
                </Link>
                <MailTime date={row.receivedAt} now={new Date(now)} className="shrink-0" />
              </li>
            ))}
          </ul>
        </Section>
      )}

      {creating && (
        <Dialog open onOpenChange={(o) => !o && setCreating(false)}>
          <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
            <DialogHeader>
              <DialogTitle>{t("context.newCustomer")}</DialogTitle>
              <DialogDescription className="break-all">
                {address ? t("context.senderAddress", { address }) : t("context.fillCustomer")}
              </DialogDescription>
            </DialogHeader>
            <CustomerForm customer={null} onDone={() => setCreating(false)} />
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}
