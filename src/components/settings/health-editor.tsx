"use client";

import { ArrowDown, ArrowUp, CircleAlert, CircleCheck, Plus, Trash2 } from "lucide-react";
import { useEffect, useRef, useState, useTransition } from "react";
import { toast } from "sonner";
import { probeHealthTargetAction, saveHealthAction } from "@/app/(app)/impostazioni/stato-server/actions";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import type { HealthCheckConfig, HealthSettings } from "@/domain/defaults";
import { HEALTH_LIMITS, healthSettingsSchema, healthTargetSchema } from "@/domain/settings-validation";
import { useLocale, useT } from "@/i18n/client";
import type { Locale } from "@/i18n/locales";
import messages from "@/i18n/messages/settings-monitoring";
import shared from "@/i18n/messages/settings-shared";
import { localizeZodIssue } from "@/i18n/zod";
import type { CheckResult } from "@/server/health";
import { SaveBar } from "./save-bar";
import { SettingsCard } from "./section";

type CheckDraft = {
  id: string;
  kind: HealthCheckConfig["kind"];
  path: string;
  expectStatus: string;
  port: string;
  tls: boolean;
  label: string;
};
type TargetDraft = { id: string; label: string; host: string; checks: CheckDraft[] };
type Draft = {
  targets: TargetDraft[];
  checkEveryMinutes: string;
  downAfterFailures: string;
  alertUserIds: string[];
  alertOnRecovery: boolean;
};
type UserOption = { id: string; name: string; email: string; active: boolean };

const newId = () => crypto.randomUUID().replaceAll("-", "").slice(0, 10);
const integerInput = (text: string) => (/^\d+$/.test(text.trim()) ? Number(text) : NaN);

function checkToDraft(c: HealthCheckConfig): CheckDraft {
  const base = { id: c.id, kind: c.kind, path: "/", expectStatus: "", port: "", tls: true, label: "" };
  if (c.kind === "https") return { ...base, path: c.path, expectStatus: c.expectStatus === undefined ? "" : String(c.expectStatus) };
  if (c.kind === "tcp") return { ...base, port: String(c.port), tls: c.tls, label: c.label };
  return base;
}

function toDraft(s: HealthSettings): Draft {
  return {
    targets: s.targets.map((t) => ({ id: t.id, label: t.label, host: t.host, checks: t.checks.map(checkToDraft) })),
    checkEveryMinutes: String(s.checkEveryMinutes),
    downAfterFailures: String(s.downAfterFailures),
    alertUserIds: s.alertUserIds,
    alertOnRecovery: s.alertOnRecovery,
  };
}

function checkFromDraft(c: CheckDraft): unknown {
  if (c.kind === "https") {
    return { id: c.id, kind: "https", path: c.path, ...(c.expectStatus.trim() ? { expectStatus: integerInput(c.expectStatus) } : {}) };
  }
  if (c.kind === "tcp") return { id: c.id, kind: "tcp", port: integerInput(c.port), tls: c.tls, label: c.label };
  return { id: c.id, kind: "dns" };
}

const targetFromDraft = (t: TargetDraft): unknown => ({ id: t.id, label: t.label, host: t.host, checks: t.checks.map(checkFromDraft) });

function move<T>(list: T[], from: number, to: number): T[] {
  if (to < 0 || to >= list.length) return list;
  const next = [...list];
  next.splice(to, 0, next.splice(from, 1)[0]);
  return next;
}

/** Draft serialized for the unsaved-changes check (recipient order is not a change). */
const comparable = (d: Draft) => JSON.stringify({ ...d, alertUserIds: [...d.alertUserIds].sort() });

/** First validation issue, prefixed with the server it belongs to ("Server 3: Indirizzo non valido"). */
function issueText(
  error: { issues: Parameters<typeof localizeZodIssue>[0][] },
  draft: Draft,
  fallback: string,
  serverN: (n: number) => string,
  locale: Locale,
): string {
  const issue = error.issues[0];
  if (!issue) return fallback;
  const [root, index] = issue.path;
  const message = localizeZodIssue(issue, locale);
  if (root === "targets" && typeof index === "number") {
    const target = draft.targets[index];
    return `${target?.label.trim() || serverN(index + 1)}: ${message}`;
  }
  return message;
}

const LINK_MARK = "\u0001";
const selectClass = "h-11 w-full rounded-md border border-input bg-transparent px-2 text-sm md:h-9";

export function HealthEditor({ initial, users }: { initial: HealthSettings; users: UserOption[] }) {
  const tm = useT(messages);
  const ts = useT(shared);
  const locale = useLocale();
  const KIND_LABEL: Record<HealthCheckConfig["kind"], string> = { https: tm("health.kind.https"), tcp: tm("health.kind.tcp"), dns: tm("health.kind.dns") };
  const serverN = (n: number) => tm("health.serverN", { n });
  const [saved, setSaved] = useState(() => toDraft(initial));
  const [draft, setDraft] = useState(saved);
  const [saving, save] = useTransition();
  const [probing, probe] = useTransition();
  const [probeFor, setProbeFor] = useState<string | null>(null);
  const [results, setResults] = useState<Record<string, CheckResult[]>>({});
  const dirty = comparable(draft) !== comparable(saved);
  // the latest draft, readable from an async probe answer that closed over an older render
  const draftRef = useRef(draft);
  useEffect(() => {
    draftRef.current = draft;
  }, [draft]);

  /** A probe result describes the values it ran with: editing the server drops it. */
  const dropResult = (index: number) => {
    const id = draft.targets[index]?.id;
    if (id) setResults((r) => (id in r ? Object.fromEntries(Object.entries(r).filter(([k]) => k !== id)) : r));
  };
  const patchTarget = (index: number, patch: Partial<TargetDraft>) => {
    dropResult(index);
    setDraft((d) => ({ ...d, targets: d.targets.map((t, i) => (i === index ? { ...t, ...patch } : t)) }));
  };
  const patchCheck = (ti: number, ci: number, patch: Partial<CheckDraft>) => {
    dropResult(ti);
    setDraft((d) => ({
      ...d,
      targets: d.targets.map((t, i) => (i === ti ? { ...t, checks: t.checks.map((c, j) => (j === ci ? { ...c, ...patch } : c)) } : t)),
    }));
  };
  const moveCheck = (ti: number, from: number, to: number) => patchTarget(ti, { checks: move(draft.targets[ti].checks, from, to) });
  function removeTarget(index: number) {
    setDraft((d) => ({ ...d, targets: d.targets.filter((_, i) => i !== index) }));
    // the focused button goes away with its section: keep keyboard users in the list
    requestAnimationFrame(() => document.getElementById("health-add-target")?.focus());
  }

  function addTarget() {
    const check: CheckDraft = { id: newId(), kind: "https", path: "/", expectStatus: "", port: "", tls: true, label: "" };
    setDraft((d) => ({ ...d, targets: [...d.targets, { id: newId(), label: "", host: "", checks: [check] }] }));
  }

  function addCheck(ti: number, kind: HealthCheckConfig["kind"]) {
    const check: CheckDraft = {
      id: newId(), kind, path: "/", expectStatus: "", tls: true,
      port: kind === "tcp" ? "443" : "", label: kind === "tcp" ? "Porta" : "", // i18n: data (the public name of the check on /health, in Italian)
    };
    patchTarget(ti, { checks: [...draft.targets[ti].checks, check] });
  }

  function onSave() {
    const parsed = healthSettingsSchema.safeParse({
      targets: draft.targets.map(targetFromDraft),
      checkEveryMinutes: integerInput(draft.checkEveryMinutes),
      downAfterFailures: integerInput(draft.downAfterFailures),
      alertUserIds: draft.alertUserIds,
      alertOnRecovery: draft.alertOnRecovery,
    });
    if (!parsed.success) {
      toast.error(issueText(parsed.error, draft, tm("health.checkSettings"), serverN, locale));
      return;
    }
    save(async () => {
      const result = await saveHealthAction(parsed.data);
      if (!result.ok) {
        toast.error(result.error);
        return;
      }
      setSaved(draft);
      toast.success(tm("common.saved"));
    });
  }

  function onProbe(index: number) {
    const target = draft.targets[index];
    const parsed = healthTargetSchema.safeParse(targetFromDraft(target));
    if (!parsed.success) {
      toast.error(`${target.label.trim() || serverN(index + 1)}: ${parsed.error.issues[0] ? localizeZodIssue(parsed.error.issues[0], locale) : tm("health.checkData")}`);
      return;
    }
    const probed = JSON.stringify(parsed.data);
    setProbeFor(target.id);
    probe(async () => {
      const result = await probeHealthTargetAction(parsed.data);
      setProbeFor(null);
      if (!result.ok) {
        toast.error(result.error);
        return;
      }
      // the admin may have edited the server while the probe ran: the answer is about the old values
      const current = draftRef.current.targets.find((t) => t.id === target.id);
      const now = current ? healthTargetSchema.safeParse(targetFromDraft(current)) : null;
      if (!now?.success || JSON.stringify(now.data) !== probed) {
        toast.info(tm("health.changedDuringProbe"));
        return;
      }
      setResults((r) => ({ ...r, [target.id]: result.results }));
    });
  }

  return (
    <div className="space-y-6">
      <SettingsCard
        id="health-targets"
        title={tm("health.targetsTitle")}
        description={
          <>
            {tm("health.targetsDescription", { link: LINK_MARK }).split(LINK_MARK)[0]}
            <a className="underline underline-offset-4" href="/health">/health</a>
            {tm("health.targetsDescription", { link: LINK_MARK }).split(LINK_MARK)[1]}
          </>
        }
        action={
          <Button id="health-add-target" type="button" variant="outline" className="min-h-11 md:min-h-8" disabled={saving || draft.targets.length >= HEALTH_LIMITS.targets} onClick={addTarget}>
            <Plus aria-hidden /> {tm("health.addTarget")}
          </Button>
        }
      >
        <fieldset className="min-w-0 space-y-5" disabled={saving}>
          {draft.targets.length === 0 && <p className="text-sm text-muted-foreground">{tm("health.noTargets")}</p>}
          {draft.targets.map((t, ti) => (
            <section key={t.id} aria-label={t.label || serverN(ti + 1)} className="space-y-4 rounded-xl border p-4">
              <div className="grid gap-4 sm:grid-cols-2">
                <Field>
                  <FieldLabel htmlFor={`health-label-${t.id}`}>{tm("health.publicName")}</FieldLabel>
                  <Input id={`health-label-${t.id}`} className="h-11 md:h-9" maxLength={60} placeholder="Posta (mail)" value={t.label}
                    onChange={(e) => patchTarget(ti, { label: e.target.value })} />
                </Field>
                <Field>
                  <FieldLabel htmlFor={`health-host-${t.id}`}>{tm("health.host")}</FieldLabel>
                  <Input id={`health-host-${t.id}`} className="h-11 md:h-9" autoCapitalize="none" spellCheck={false} placeholder="server.example.com"
                    value={t.host} onChange={(e) => patchTarget(ti, { host: e.target.value })} />
                  <FieldDescription>{tm("health.hostHint")}</FieldDescription>
                </Field>
              </div>

              <ul className="space-y-3">
                {t.checks.map((c, ci) => (
                  <li key={c.id} className="grid gap-3 rounded-lg border bg-muted/30 p-3 sm:grid-cols-[minmax(0,10rem)_minmax(0,1fr)_auto]">
                    <Field>
                      <FieldLabel htmlFor={`health-kind-${c.id}`}>{tm("health.type")}</FieldLabel>
                      <select id={`health-kind-${c.id}`} className={selectClass} value={c.kind}
                        onChange={(e) => patchCheck(ti, ci, { kind: e.target.value as CheckDraft["kind"], ...(e.target.value === "tcp" && !c.port ? { port: "443", label: c.label || "Porta" } : {}) })}>
                        {Object.entries(KIND_LABEL).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                      </select>
                    </Field>
                    <div className="grid min-w-0 gap-3 sm:grid-cols-2">
                      {c.kind === "https" && (
                        <>
                          <Field>
                            <FieldLabel htmlFor={`health-path-${c.id}`}>{tm("health.path")}</FieldLabel>
                            <Input id={`health-path-${c.id}`} className="h-11 md:h-9" autoCapitalize="none" spellCheck={false} value={c.path}
                              onChange={(e) => patchCheck(ti, ci, { path: e.target.value })} />
                          </Field>
                          <Field>
                            <FieldLabel htmlFor={`health-status-${c.id}`}>{tm("health.expectStatus")}</FieldLabel>
                            <Input id={`health-status-${c.id}`} inputMode="numeric" className="h-11 md:h-9" placeholder={tm("health.expectStatusPlaceholder")} value={c.expectStatus}
                              onChange={(e) => patchCheck(ti, ci, { expectStatus: e.target.value })} />
                          </Field>
                        </>
                      )}
                      {c.kind === "tcp" && (
                        <>
                          <Field>
                            <FieldLabel htmlFor={`health-name-${c.id}`}>{tm("health.checkName")}</FieldLabel>
                            <Input id={`health-name-${c.id}`} className="h-11 md:h-9" maxLength={40} placeholder="SMTP" value={c.label}
                              onChange={(e) => patchCheck(ti, ci, { label: e.target.value })} />
                          </Field>
                          <Field>
                            <FieldLabel htmlFor={`health-port-${c.id}`}>{tm("health.port")}</FieldLabel>
                            <Input id={`health-port-${c.id}`} inputMode="numeric" className="h-11 md:h-9" value={c.port}
                              onChange={(e) => patchCheck(ti, ci, { port: e.target.value })} />
                          </Field>
                          <FieldLabel htmlFor={`health-tls-${c.id}`} className="min-h-11 font-normal sm:col-span-2">
                            <Checkbox id={`health-tls-${c.id}`} checked={c.tls} onCheckedChange={(v) => patchCheck(ti, ci, { tls: v === true })} />
                            {tm("health.tls")}
                          </FieldLabel>
                        </>
                      )}
                      {c.kind === "dns" && <p className="self-end pb-2 text-sm text-muted-foreground">{tm("health.dnsHint")}</p>}
                    </div>
                    <div className="flex items-end">
                      <Button type="button" variant="ghost" size="icon" className="size-11 md:size-9" aria-label={tm("health.checkMoveUp", { kind: KIND_LABEL[c.kind], server: t.label || tm("health.thisServer") })}
                        disabled={ci === 0} onClick={() => moveCheck(ti, ci, ci - 1)}>
                        <ArrowUp aria-hidden />
                      </Button>
                      <Button type="button" variant="ghost" size="icon" className="size-11 md:size-9" aria-label={tm("health.checkMoveDown", { kind: KIND_LABEL[c.kind], server: t.label || tm("health.thisServer") })}
                        disabled={ci === t.checks.length - 1} onClick={() => moveCheck(ti, ci, ci + 1)}>
                        <ArrowDown aria-hidden />
                      </Button>
                      <Button type="button" variant="ghost" size="icon" className="size-11 md:size-9" aria-label={tm("health.checkRemove", { kind: KIND_LABEL[c.kind], server: t.label || tm("health.thisServer") })}
                        disabled={t.checks.length <= 1}
                        onClick={() => patchTarget(ti, { checks: t.checks.filter((_, j) => j !== ci) })}>
                        <Trash2 aria-hidden />
                      </Button>
                    </div>
                  </li>
                ))}
              </ul>

              <div className="flex flex-wrap items-center gap-2">
                {(["https", "tcp", "dns"] as const).map((kind) => (
                  <Button key={kind} type="button" variant="outline" className="min-h-11 md:min-h-8"
                    disabled={t.checks.length >= HEALTH_LIMITS.checksPerTarget} onClick={() => addCheck(ti, kind)}>
                    <Plus aria-hidden /> {KIND_LABEL[kind]}
                  </Button>
                ))}
                <span className="grow" />
                <Button type="button" variant="outline" className="min-h-11 md:min-h-8" disabled={probing} onClick={() => onProbe(ti)}>
                  {probing && probeFor === t.id ? tm("health.probing") : tm("health.probe")}
                </Button>
                <Button type="button" variant="ghost" size="icon" className="size-11 md:size-8" aria-label={tm("health.targetMoveUp", { server: t.label || tm("health.theServer") })}
                  disabled={ti === 0} onClick={() => setDraft((d) => ({ ...d, targets: move(d.targets, ti, ti - 1) }))}>
                  <ArrowUp aria-hidden />
                </Button>
                <Button type="button" variant="ghost" size="icon" className="size-11 md:size-8" aria-label={tm("health.targetMoveDown", { server: t.label || tm("health.theServer") })}
                  disabled={ti === draft.targets.length - 1} onClick={() => setDraft((d) => ({ ...d, targets: move(d.targets, ti, ti + 1) }))}>
                  <ArrowDown aria-hidden />
                </Button>
                <Button type="button" variant="ghost" size="icon" className="size-11 md:size-8" aria-label={tm("health.targetRemove", { server: t.label || tm("health.theServer") })}
                  onClick={() => removeTarget(ti)}>
                  <Trash2 aria-hidden />
                </Button>
              </div>

              {results[t.id] && (
                <div aria-live="polite" className="space-y-1 rounded-lg border p-3 text-sm" data-testid={`health-result-${t.id}`}>
                  <p className="font-medium">{tm("health.resultTitle")}</p>
                  <ul className="space-y-1">
                    {results[t.id].map((r) => {
                      const check = t.checks.find((c) => c.id === r.checkKey);
                      return (
                        <li key={r.checkKey} className="flex flex-wrap items-center gap-x-2">
                          {r.ok ? <CircleCheck aria-hidden className="size-4 text-success" /> : <CircleAlert aria-hidden className="size-4 text-destructive" />}
                          <span className="font-medium">{check ? (check.kind === "tcp" ? check.label : KIND_LABEL[check.kind]) : r.checkKey}</span>
                          <span>{r.ok ? tm("health.resultOk") : tm("health.resultFailed")}</span>
                          {r.latencyMs !== null && <span className="text-muted-foreground">{r.latencyMs} ms</span>}
                          {r.certDaysLeft !== null && <span className="text-muted-foreground">{tm.plural("health.resultCert", r.certDaysLeft)}</span>}
                          {r.detail && <span className="break-all text-muted-foreground">{r.detail}</span>}
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}
            </section>
          ))}
        </fieldset>
      </SettingsCard>

      <SettingsCard id="health-alerts" title={tm("health.alertsTitle")}>
        <fieldset className="min-w-0 space-y-4" disabled={saving}>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field>
              <FieldLabel htmlFor="health-every">{tm("health.every")}</FieldLabel>
              <Input id="health-every" inputMode="numeric" className="h-11 md:h-9" value={draft.checkEveryMinutes}
                onChange={(e) => setDraft((d) => ({ ...d, checkEveryMinutes: e.target.value }))} />
              <FieldDescription>{tm("health.everyHint")}</FieldDescription>
            </Field>
            <Field>
              <FieldLabel htmlFor="health-failures">{tm("common.failuresInARow")}</FieldLabel>
              <Input id="health-failures" inputMode="numeric" className="h-11 md:h-9" value={draft.downAfterFailures}
                onChange={(e) => setDraft((d) => ({ ...d, downAfterFailures: e.target.value }))} />
              <FieldDescription>{tm("health.failuresHint")}</FieldDescription>
            </Field>
          </div>
          <fieldset>
            <legend className="text-sm font-medium">{tm("common.whoGetsAlerts")}</legend>
            <FieldDescription>{tm("common.whoGetsAlertsHint")}</FieldDescription>
            <ul className="mt-2 grid gap-x-4 sm:grid-cols-2">
              {users.map((u) => {
                const id = `health-alert-${u.id}`;
                return (
                  <li key={u.id}>
                    <FieldLabel htmlFor={id} className="min-h-11 font-normal">
                      <Checkbox id={id} checked={draft.alertUserIds.includes(u.id)} onCheckedChange={(checked) => setDraft((d) => ({
                        ...d,
                        alertUserIds: checked === true ? [...d.alertUserIds, u.id] : d.alertUserIds.filter((v) => v !== u.id),
                      }))} />
                      <span className="min-w-0 wrap-break-word">
                        {u.name}{u.active ? "" : tm("common.deactivated")}
                        <span className="block text-xs text-muted-foreground">{u.email}</span>
                      </span>
                    </FieldLabel>
                  </li>
                );
              })}
            </ul>
          </fieldset>
          <FieldLabel htmlFor="health-recovery" className="min-h-11">
            <Switch id="health-recovery" checked={draft.alertOnRecovery} onCheckedChange={(v) => setDraft((d) => ({ ...d, alertOnRecovery: v }))} />
            {tm("health.recovery")}
          </FieldLabel>
          <p className="text-sm text-muted-foreground">{tm("health.certNote")}</p>
        </fieldset>
      </SettingsCard>

      <SaveBar dirty={dirty} pending={saving} onSave={onSave} onReset={() => setDraft(saved)} />
    </div>
  );
}
