"use client";

import { Store, Truck } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { toast } from "sonner";
import { createJobAction } from "@/app/(app)/w/[ws]/nuova/actions";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { symptomsFor, type Workspace } from "@/domain/catalog";
import {
  canLinkRecovery,
  draftKey,
  draftToPayload,
  emptyDraft,
  INTAKE_MODE_OPTIONS,
  isMultiDisk,
  MSG,
  newDevice,
  URGENCY_OPTIONS,
  validateDraft,
  visibleDevices,
  type CustomerOption,
  type DraftDevice,
  type FieldErrors,
  type IntakeAfter,
  type IntakeDraft,
  type StoredDraft,
  type SerialCheckDto,
} from "@/domain/intake";
import { normalizeSerial } from "@/domain/serial";
import { useHydrated } from "@/hooks/use-hydrated";
import { CustomerPicker } from "./customer-picker";
import { afterSave, autosaveDraft, discardOffered, openDrafts, resumeOffered } from "./draft-store";
import { DeviceList, DeviceTypePicker, LinkedJobPicker } from "./device-fields";
import { DraftOffer } from "./draft-offer";
import { URGENCY_ON } from "./field-styles";
import { Section, Segmented } from "./form-section";
import { IntakeActionBar } from "./intake-action-bar";
import { RecoveryFields } from "./recovery-fields";
import { needsDuplicateChoice, type SerialCheckState } from "./serial-field";
import { SymptomChips } from "./symptom-chips";

export type IntakePrefill = {
  customer: CustomerOption;
  linkedJob: { id: string; code: string };
  deviceType: string;
};

/** Fields the form renders an error next to; anything else goes to the form-level alert. */
const SHOWN = /^(customerId|deviceType|description|linkedJobId|devices\.\d+\.serial)$/;

/** Stored drafts at mount (see draft-store): never throws when storage is unavailable. */
function openStored(key: string, ws: Workspace): { offer: StoredDraft | null; work: IntakeDraft | null } {
  try {
    return openDrafts(localStorage, key, ws);
  } catch {
    return { offer: null, work: null };
  }
}

function omit(e: FieldErrors, keys: string[]): FieldErrors {
  if (!keys.some((k) => k in e)) return e;
  const next = { ...e };
  for (const k of keys) delete next[k];
  return next;
}

/**
 * "Nuova presa in carico": Cliente · Dispositivo · Problema, with live serial check,
 * draft autosave in localStorage and a sticky action bar on mobile.
 */
export function IntakeForm({
  workspace,
  userId,
  prefill,
}: {
  workspace: Workspace;
  /** Current user: drafts are stored per user. */
  userId: string;
  prefill?: IntakePrefill;
}) {
  // Remount once hydrated so the stored draft can be read in a state initializer
  // (the server render never sees localStorage).
  const hydrated = useHydrated();
  return (
    <IntakeFormInner key={hydrated ? "client" : "server"} hydrated={hydrated} ws={workspace} userId={userId} prefill={prefill} />
  );
}

function IntakeFormInner({
  hydrated,
  ws,
  userId,
  prefill,
}: {
  hydrated: boolean;
  ws: Workspace;
  userId: string;
  prefill?: IntakePrefill;
}) {
  const storageKey = draftKey(ws, userId);
  const router = useRouter();
  const formRef = useRef<HTMLFormElement>(null);
  // A stored draft is offered even with a ?da= prefill and is never replaced before the user
  // chooses; work typed meanwhile lives in its own key and is restored after a reload. With a
  // prefill the prefill wins over that restored work (the link was opened on purpose).
  const [stored] = useState(() => (hydrated ? openStored(storageKey, ws) : { offer: null, work: null }));
  const [offer, setOffer] = useState<StoredDraft | null>(stored.offer);
  const [draft, setDraft] = useState<IntakeDraft>(() => (stored.work && !prefill ? stored.work : emptyDraft(ws, prefill)));
  const [errors, setErrors] = useState<FieldErrors>({});
  const [checks, setChecks] = useState<Record<string, SerialCheckState>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [pending, setPending] = useState<IntakeAfter | null>(null);
  const alertRef = useRef<HTMLDivElement>(null);
  const dirty = useRef(false);
  const saved = useRef(false);

  // Autosave on every user change (never before the first one, never after saving). While
  // "Riprendi bozza" is on offer the work goes to a key of its own, so neither draft is lost.
  useEffect(() => {
    if (!dirty.current || saved.current) return;
    try {
      autosaveDraft(localStorage, storageKey, draft, !!offer, new Date());
    } catch {
      // storage full or disabled: the form keeps working without a draft
    }
  }, [draft, storageKey, offer]);

  const update = (fn: (d: IntakeDraft) => IntakeDraft, clear: string[] = []) => {
    dirty.current = true;
    setDraft(fn);
    if (clear.length) setErrors((e) => omit(e, clear));
  };
  const set = <K extends keyof IntakeDraft>(key: K, value: IntakeDraft[K], clear: string[] = []) =>
    update((d) => ({ ...d, [key]: value }), clear);

  const onCheck = useCallback((key: string, normalized: string, result: SerialCheckDto | "error") => {
    setChecks((c) => ({ ...c, [key]: { for: normalized, result } }));
  }, []);

  const rows = visibleDevices(draft);
  const multi = isMultiDisk(ws, draft.deviceType);
  const rd = ws === "rd";

  function setType(type: string) {
    const allowed = symptomsFor(type);
    update((d) => ({ ...d, deviceType: type, symptoms: d.symptoms.filter((s) => allowed.includes(s)) }), ["deviceType"]);
  }
  function changeDevice(i: number, patch: Partial<DraftDevice>) {
    update((d) => ({ ...d, devices: d.devices.map((x, j) => (j === i ? { ...x, ...patch } : x)) }), [`devices.${i}.serial`]);
  }
  function addDisk() {
    const nd = newDevice();
    update((d) => ({ ...d, devices: [...visibleDevices(d), nd] }));
    requestAnimationFrame(() => document.getElementById(`dev-${nd.key}-serial`)?.focus());
  }
  function removeDisk(i: number) {
    update((d) => ({ ...d, devices: d.devices.filter((_, j) => j !== i) }), Object.keys(errors).filter((k) => k.startsWith("devices.")));
  }

  function focusFirstError() {
    const el = formRef.current?.querySelector<HTMLElement>('[data-invalid="true"], [data-slot="alert"]');
    if (!el) return;
    el.scrollIntoView({ behavior: "smooth", block: "center" });
    const inputs = [...el.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("input, textarea")];
    const target =
      inputs.find((i) => !i.value) ?? inputs[0] ?? el.querySelector<HTMLElement>("button") ?? (el === alertRef.current ? el : null);
    target?.focus({ preventScroll: true });
  }

  function showErrors(e: FieldErrors, formLevel?: string) {
    const shown: FieldErrors = {};
    const other: string[] = formLevel ? [formLevel] : [];
    for (const [k, msg] of Object.entries(e)) {
      if (SHOWN.test(k)) shown[k] = msg;
      else if (/^devices\.\d+\.type$/.test(k)) shown.deviceType = msg;
      else other.push(msg);
    }
    flushSync(() => {
      setErrors(shown);
      setFormError(other.length ? other.join(" · ") : null);
    });
    focusFirstError();
  }

  async function submit(after: IntakeAfter) {
    if (pending) return;
    const pendingChoice = rows.flatMap((d, i) => (needsDuplicateChoice(d, checks[d.key]) ? [i] : []));
    const local = validateDraft(draft, pendingChoice);
    if (Object.keys(local).length) {
      showErrors(local);
      toast.error("Controlla i campi evidenziati");
      return;
    }
    setPending(after);
    setFormError(null);
    try {
      const r = await createJobAction(draftToPayload(draft), after, draft.intakeId);
      if (r.ok) {
        saved.current = true;
        // clears this intake's key; a draft still on offer is offered once more, then dropped
        try {
          afterSave(localStorage, storageKey, offer);
        } catch {}
        toast.success(`Pratica ${r.code} creata`);
        router.push(r.url);
        return;
      }
      const fieldErrors = { ...r.fieldErrors };
      if (r.duplicate) {
        const { deviceIndex, existing } = r.duplicate;
        const dev = rows[deviceIndex];
        if (dev) {
          setChecks((c) => ({ ...c, [dev.key]: { for: normalizeSerial(dev.serial), result: existing } }));
          setDraft((d) => ({
            ...d,
            devices: d.devices.map((x) => (x.key === dev.key ? { ...x, sameAsDeviceId: undefined, differentDevice: undefined } : x)),
          }));
          fieldErrors[`devices.${deviceIndex}.serial`] = MSG.duplicateChoice;
        }
      }
      showErrors(fieldErrors, r.formError);
      toast.error(r.duplicate ? "Seriale già registrato: indica se è lo stesso dispositivo" : r.formError ?? "Controlla i campi evidenziati");
    } catch {
      flushSync(() => setFormError("Connessione non riuscita. Controlla la rete e riprova."));
      alertRef.current?.focus();
      toast.error("Connessione non riuscita: controlla la rete e riprova");
    } finally {
      if (!saved.current) setPending(null);
    }
  }

  const disabled = !hydrated || !!pending;

  return (
    <form
      ref={formRef}
      noValidate
      onSubmit={(e) => e.preventDefault()}
      className="mx-auto grid max-w-3xl gap-4 md:gap-6"
      aria-busy={!!pending}
    >
      {offer && (
        <DraftOffer
          offer={offer}
          onResume={() => {
            try {
              resumeOffered(localStorage, storageKey);
            } catch {}
            setDraft(offer.draft);
            setChecks({});
            setErrors({});
            setOffer(null);
          }}
          onDiscard={() => {
            try {
              discardOffered(localStorage, storageKey);
            } catch {}
            setOffer(null);
          }}
        />
      )}

      <Section n={1} ws={ws} title="Cliente">
        <CustomerPicker
          value={draft.customer}
          onChange={(c) =>
            // a link belongs to that customer: changing customer drops it (incl. the ?da= prefill)
            update(
              (d) => {
                const same = !!c && c.id === d.customer?.id;
                return { ...d, customer: c, linkedJob: same ? d.linkedJob : null };
              },
              ["customerId", "linkedJobId"],
            )
          }
          error={errors.customerId}
        />
      </Section>

      <Section n={2} ws={ws} title={multi ? "Dispositivi" : "Dispositivo"}>
        <DeviceTypePicker ws={ws} value={draft.deviceType} onChange={setType} error={errors.deviceType} />
        <DeviceList
          ws={ws}
          type={draft.deviceType}
          devices={draft.devices}
          checks={checks}
          errors={errors}
          onDeviceChange={changeDevice}
          onAdd={addDisk}
          onRemove={removeDisk}
          onCheck={onCheck}
        />
        {canLinkRecovery(ws, draft.deviceType) && (
          <LinkedJobPicker
            customerId={draft.customer?.id ?? null}
            value={draft.linkedJob}
            onChange={(j) => set("linkedJob", j, ["linkedJobId"])}
            error={errors.linkedJobId}
          />
        )}
        <div className="grid gap-4 md:grid-cols-2">
          <Field>
            <FieldLabel htmlFor="accessories">Accessori consegnati</FieldLabel>
            <Input
              id="accessories"
              value={draft.accessories}
              onChange={(e) => set("accessories", e.target.value)}
              placeholder="Es. alimentatore, cavo USB"
              className="h-11 md:h-9"
            />
          </Field>
          <Field>
            <FieldLabel htmlFor="visual">Condizioni visive</FieldLabel>
            <Input
              id="visual"
              value={draft.visualCondition}
              onChange={(e) => set("visualCondition", e.target.value)}
              placeholder="Es. graffi sul case, etichetta strappata"
              className="h-11 md:h-9"
            />
          </Field>
        </div>
      </Section>

      <Section n={3} ws={ws} title="Problema">
        {draft.deviceType && symptomsFor(draft.deviceType).length > 0 && (
          <Field>
            <FieldLabel id="symptoms-label">Sintomi</FieldLabel>
            <SymptomChips
              type={draft.deviceType}
              value={draft.symptoms}
              onChange={(v) => set("symptoms", v)}
              labelledBy="symptoms-label"
            />
          </Field>
        )}
        <Field data-invalid={!!errors.description || undefined}>
          <FieldLabel htmlFor="description">Descrizione del problema</FieldLabel>
          <Textarea
            id="description"
            value={draft.description}
            onChange={(e) => set("description", e.target.value, ["description"])}
            aria-invalid={!!errors.description || undefined}
            aria-describedby={errors.description ? "description-error" : undefined}
            placeholder="Cosa è successo e cosa chiede il cliente"
            rows={3}
            className="min-h-24 text-base md:text-sm"
          />
          <FieldError id="description-error">{errors.description}</FieldError>
        </Field>

        {rd && <RecoveryFields draft={draft} set={set} hydrated={hydrated} />}

        <div className="grid gap-4 md:grid-cols-2">
          <Segmented
            id="urgency"
            label="Urgenza"
            value={draft.urgency}
            options={URGENCY_OPTIONS}
            onChange={(v) => set("urgency", v)}
            itemClass={(k) => URGENCY_ON[k]}
          />
          <Segmented
            id="intake-mode"
            label="Ingresso"
            value={draft.intakeMode}
            options={INTAKE_MODE_OPTIONS}
            onChange={(v) => set("intakeMode", v)}
            icons={{ banco: Store, corriere: Truck }}
            itemClass={() => "data-[state=on]:bg-muted"}
          />
        </div>
        {draft.intakeMode === "corriere" && (
          <Field>
            <FieldLabel htmlFor="tracking">Tracking</FieldLabel>
            <Input
              id="tracking"
              value={draft.tracking}
              onChange={(e) => set("tracking", e.target.value)}
              placeholder="Numero di spedizione"
              autoComplete="off"
              className="h-11 font-mono placeholder:font-sans md:h-9"
            />
          </Field>
        )}
      </Section>

      {formError && (
        <Alert ref={alertRef} variant="destructive" tabIndex={-1} className="outline-none focus-visible:ring-[3px] focus-visible:ring-destructive/30">
          <AlertTitle>Pratica non salvata</AlertTitle>
          <AlertDescription>{formError}</AlertDescription>
        </Alert>
      )}

      <IntakeActionBar pending={pending} disabled={disabled} submit={(after) => void submit(after)} />
    </form>
  );
}
