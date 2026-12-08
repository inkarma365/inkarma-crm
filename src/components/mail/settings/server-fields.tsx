"use client";

import { CircleCheck, CircleX, Loader2 } from "lucide-react";
import { useState, useTransition, type ReactNode } from "react";
import { testConnectionAction } from "@/app/(app)/posta/impostazioni/caselle/actions";
import type { ConnectionInput, ConnectionTest } from "@/app/(app)/posta/impostazioni/caselle/test-connection";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { MAIL_SECURITIES, type MailSecurity } from "@/domain/mail/types";
import { CONTROL, FormField, NativeSelect } from "./fields";
import { portFor } from "./logic";
import accounts from "@/i18n/messages/mailset-accounts";
import labels from "@/i18n/messages/labels";
import { useT } from "@/i18n/client";

/** Ports are typed as text and converted when sent. */
export type ServerDraft = {
  imapHost: string;
  imapPort: string;
  imapSecurity: MailSecurity;
  smtpHost: string;
  smtpPort: string;
  smtpSecurity: MailSecurity;
  username: string;
};

export const portNumber = (v: string) => (v.trim() === "" ? Number.NaN : Number(v));

export const serverValues = (d: ServerDraft) => ({
  imapHost: d.imapHost.trim(),
  imapPort: portNumber(d.imapPort),
  imapSecurity: d.imapSecurity,
  smtpHost: d.smtpHost.trim(),
  smtpPort: portNumber(d.smtpPort),
  smtpSecurity: d.smtpSecurity,
  username: d.username.trim(),
});

function ServerGroup({
  protocol,
  legend,
  value,
  onChange,
}: {
  protocol: "imap" | "smtp";
  legend: string;
  value: ServerDraft;
  onChange: (patch: Partial<ServerDraft>) => void;
}) {
  const t = useT(accounts);
  const tl = useT(labels);
  const host = `${protocol}Host` as const;
  const port = `${protocol}Port` as const;
  const security = `${protocol}Security` as const;
  const name = protocol.toUpperCase();
  return (
    <fieldset className="grid min-w-0 gap-3 sm:grid-cols-[minmax(0,1fr)_6rem_9rem]">
      <legend className="mb-2 text-sm font-semibold">{legend}</legend>
      <FormField label={t("server.serverLabel", { name })}>
        {(id) => (
          <Input id={id} className={CONTROL} value={value[host]} placeholder={`${protocol}.example.com`} autoCapitalize="off" spellCheck={false} onChange={(e) => onChange({ [host]: e.target.value })} />
        )}
      </FormField>
      <FormField label={t("server.portLabel", { name })}>
        {(id) => <Input id={id} className={CONTROL} type="number" inputMode="numeric" min={1} max={65535} value={value[port]} onChange={(e) => onChange({ [port]: e.target.value })} />}
      </FormField>
      <FormField label={t("server.securityLabel", { name })}>
        {(id) => (
          <NativeSelect
            id={id}
            value={value[security]}
            onChange={(e) => {
              const next = e.target.value as MailSecurity;
              onChange({ [security]: next, [port]: String(portFor(protocol, next, portNumber(value[port]))) });
            }}
          >
            {MAIL_SECURITIES.map((s) => (
              <option key={s} value={s}>
                {tl(`mail.security.${s}`)}
              </option>
            ))}
          </NativeSelect>
        )}
      </FormField>
    </fieldset>
  );
}

/** IMAP and SMTP server, and the user name. `children` sits beside the user name (the password). */
export function ServerFields({
  value,
  onChange,
  children,
}: {
  value: ServerDraft;
  onChange: (patch: Partial<ServerDraft>) => void;
  children?: ReactNode;
}) {
  const t = useT(accounts);
  return (
    <div className="space-y-5">
      <ServerGroup protocol="imap" legend={t("server.imapLegend")} value={value} onChange={onChange} />
      <ServerGroup protocol="smtp" legend={t("server.smtpLegend")} value={value} onChange={onChange} />
      <div className="grid gap-3 sm:grid-cols-2">
        <FormField label={t("server.username")} hint={t("server.usernameHint")}>
          {(id, d) => (
            <Input id={id} aria-describedby={d} className={CONTROL} value={value.username} autoComplete="off" autoCapitalize="off" spellCheck={false} onChange={(e) => onChange({ username: e.target.value })} />
          )}
        </FormField>
        {children}
      </div>
    </div>
  );
}

function Outcome({ name, check }: { name: string; check: ConnectionTest["imap"] }) {
  const Icon = check.ok ? CircleCheck : CircleX;
  return (
    <li className={`flex items-start gap-2 text-sm ${check.ok ? "" : "text-destructive"}`}>
      <Icon className={`mt-0.5 size-4 shrink-0 ${check.ok ? "text-emerald-600 dark:text-emerald-400" : ""}`} aria-hidden />
      <span>
        <strong className="font-semibold">{name}:</strong> {check.ok ? check.detail : check.error}
      </span>
    </li>
  );
}

/** «Prova connessione»: IMAP and SMTP separately, each saying what is wrong. Stores nothing. */
export function ConnectionTester({ input }: { input: () => ConnectionInput }) {
  const t = useT(accounts);
  const [pending, start] = useTransition();
  const [result, setResult] = useState<{ test?: ConnectionTest; error?: string }>({});
  return (
    <div className="space-y-2">
      <Button
        type="button"
        variant="outline"
        className="h-11 md:h-8"
        disabled={pending}
        onClick={() =>
          start(async () => {
            setResult({});
            const r = await testConnectionAction(input()).catch(() => ({ ok: false as const, error: t("server.testFailed") }));
            setResult(r.ok ? { test: r.test } : { error: r.error });
          })
        }
      >
        {pending && <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden />}
        {t("server.test")}
      </Button>
      <div aria-live="polite">
        {pending && <p className="text-sm text-muted-foreground">{t("server.testing")}</p>}
        {result.error && <p className="text-sm text-destructive">{result.error}</p>}
        {result.test && (
          <ul className="space-y-1">
            <Outcome name="IMAP" check={result.test.imap} />
            <Outcome name="SMTP" check={result.test.smtp} />
          </ul>
        )}
      </div>
    </div>
  );
}
