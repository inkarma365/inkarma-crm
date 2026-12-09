"use client";

import { KeyRound, Loader2, MoreHorizontal, Pencil, Plus, Ban } from "lucide-react";
import Link from "next/link";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { revokeKeyAction } from "@/app/(app)/impostazioni/api/actions";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useFormat, useT } from "@/i18n/client";
import messages from "@/i18n/messages/api-settings";
import { useHydrated } from "@/hooks/use-hydrated";
import { cn } from "@/lib/utils";
import { SettingsCard } from "../section";
import type { AccountView } from "./accounts-card";
import { EditKeyDialog, type EditableKey } from "./edit-key-dialog";
import { NewKeyDialog } from "./new-key-dialog";
import { BUCKETS, formatQuota, type QuotaValues } from "./quota-fields";
import { presetOf } from "./scope-picker";

/** What the client gets per key: never the secret hash. Dates arrive as `Date` (serialized by RSC). */
export type KeyView = {
  id: string;
  name: string;
  note: string;
  keyId: string;
  accountName: string;
  scopes: string[];
  preset: string;
  allowedCidrs: string[] | null;
  quotas: QuotaValues;
  usage: QuotaValues;
  createdByName: string;
  createdAt: Date;
  expiresAt: Date;
  lastUsedAt: Date | null;
  lastUsedIp: string | null;
  revokedAt: Date | null;
  revokedByName: string | null;
  status: "active" | "expired" | "revoked";
  calls24h: number;
  errors24h: number;
};

const STATUS_CLASS: Record<KeyView["status"], string> = {
  active: "border-emerald-600/30 text-emerald-700 dark:text-emerald-400",
  expired: "",
  revoked: "",
};

/** Key list, "Nuova chiave", edit (downwards only) and revoke with confirmation. */
export function KeysCard({
  keys,
  accounts,
  defaults,
  defaultDays,
  maxDays,
}: {
  keys: KeyView[];
  accounts: AccountView[];
  defaults: QuotaValues;
  defaultDays: number;
  maxDays: number;
}) {
  const t = useT(messages);
  const format = useFormat();
  const hydrated = useHydrated();
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<EditableKey | null>(null);
  const [revoking, setRevoking] = useState<KeyView | null>(null);
  const [busy, start] = useTransition();

  function revoke() {
    const k = revoking;
    if (!k) return;
    start(async () => {
      const r = await revokeKeyAction(k.id);
      if (!r.ok) {
        toast.error(r.error);
        return;
      }
      setRevoking(null);
      toast.success(t("keys.revokedToast", { name: k.name }));
    });
  }

  return (
    <SettingsCard
      id="api-chiavi"
      title={t("keys.title")}
      description={
        <>
          {t("keys.description")}{" "}
          <Link href="/impostazioni/api/registro" className="underline underline-offset-2">
            {t("keys.logLink")}
          </Link>
          .
        </>
      }
      action={
        <Button className="h-11 md:h-8" onClick={() => setCreating(true)} disabled={!hydrated} data-hydrated={hydrated}>
          <Plus aria-hidden />
          {t("keys.new")}
        </Button>
      }
    >
      {keys.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("keys.empty")}</p>
      ) : (
        <ul className="-mx-2 divide-y">
          {keys.map((k) => (
            <li key={k.id} className={cn("grid gap-2 px-2 py-4", k.status !== "active" && "text-muted-foreground")} data-testid="api-key">
              <div className="flex items-start gap-3">
                <KeyRound className="mt-1 hidden size-5 shrink-0 sm:block" aria-hidden />
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-2 font-medium">
                    <span className="truncate">{k.name}</span>
                    <Badge variant="outline" className={STATUS_CLASS[k.status]} data-testid="api-key-status">
                      {t(`keys.status.${k.status}`)}
                    </Badge>
                    <Badge variant="secondary">{t(`preset.${presetOf(k.scopes)}`)}</Badge>
                  </p>
                  <p className="font-mono text-xs">inkcrm_{k.keyId}_…</p>
                </div>
                {k.status === "active" && (
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button variant="ghost" className="size-11 shrink-0 md:size-8" aria-label={t("keys.actionsFor", { name: k.name })} disabled={!hydrated || busy}>
                        <MoreHorizontal aria-hidden />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem
                        className="min-h-11 md:min-h-8"
                        onSelect={() =>
                          setEditing({ id: k.id, name: k.name, note: k.note, scopes: k.scopes, allowedCidrs: k.allowedCidrs, quotas: k.quotas })
                        }
                      >
                        <Pencil aria-hidden /> {t("keys.edit")}
                      </DropdownMenuItem>
                      <DropdownMenuItem className="min-h-11 md:min-h-8" variant="destructive" onSelect={() => setRevoking(k)}>
                        <Ban aria-hidden /> {t("keys.revoke")}
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                )}
              </div>
              <dl className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
                <Row label={t("keys.account")} value={k.accountName} />
                <Row label={t("keys.created")} value={t("keys.byName", { date: format.date(k.createdAt), name: k.createdByName })} />
                <Row label={t("keys.expires")} value={format.date(k.expiresAt)} />
                <Row label={t("keys.lastUse")} value={k.lastUsedAt ? `${format.dateTime(k.lastUsedAt)}${k.lastUsedIp ? ` · ${k.lastUsedIp}` : ""}` : t("keys.never")} />
                <Row label={t("keys.scope")} value={`${k.scopes.length}`} />
                <Row label={t("keys.last24h")} value={t("keys.usage24h", { calls: k.calls24h, errors: k.errors24h })} />
                {k.allowedCidrs && <Row label={t("keys.allowedIps")} value={k.allowedCidrs.join(", ")} />}
                {k.revokedAt && <Row label={t("keys.revoked")} value={t("keys.byName", { date: format.date(k.revokedAt), name: k.revokedByName ?? "—" })} />}
              </dl>
              {k.status === "active" && (
                <p className="text-xs text-muted-foreground">
                  {t("keys.today")}{" "}
                  {BUCKETS.map((b) => `${t(`quota.${b}`)} ${formatQuota(b, k.usage[b], format.number)} / ${formatQuota(b, k.quotas[b], format.number)}`).join(" · ")}
                </p>
              )}
            </li>
          ))}
        </ul>
      )}

      <NewKeyDialog open={creating} onOpenChange={setCreating} accounts={accounts} defaults={defaults} defaultDays={defaultDays} maxDays={maxDays} />
      <EditKeyDialog keyRow={editing} onClose={() => setEditing(null)} />

      <AlertDialog open={revoking !== null} onOpenChange={(o) => !o && !busy && setRevoking(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("keys.revokeTitle", { name: revoking?.name ?? "" })}</AlertDialogTitle>
            <AlertDialogDescription>
              {t("keys.revokeText")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="h-11 md:h-8" disabled={busy}>
              {t("keys.cancel")}
            </AlertDialogCancel>
            <AlertDialogAction
              className="h-11 md:h-8"
              variant="destructive"
              disabled={busy}
              onClick={(e) => {
                e.preventDefault();
                revoke();
              }}
            >
              {busy && <Loader2 className="animate-spin" aria-hidden />}
              {t("keys.revokeConfirm")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </SettingsCard>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex min-w-0 gap-2">
      <dt className="shrink-0 text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words">{value}</dd>
    </div>
  );
}
