"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { toast } from "sonner";
import { createJobAction } from "@/app/(app)/progetti/nuovo/actions";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import type { CategoryRow } from "@/server/categories";
import {
  draftKey,
  draftToPayload,
  emptyDraft,
  TITLE_MAX,
  URGENCY_OPTIONS,
  validateDraft,
  type CustomerOption,
  type FieldErrors,
  type IntakeAfter,
  type IntakeDraft,
  type StoredDraft,
} from "@/domain/intake";
import { useLocale, useT } from "@/i18n/client";
import { localizeMessage } from "@/i18n/zod";
import customersIntake from "@/i18n/messages/customers-intake";
import { useHydrated } from "@/hooks/use-hydrated";
import { CustomerPicker } from "./customer-picker";
import { afterSave, autosaveDraft, discardOffered, openDrafts, resumeOffered } from "./draft-store";
import { DraftOffer } from "./draft-offer";
import { URGENCY_ON } from "./field-styles";
import { Section, Segmented } from "./form-section";
import { IntakeActionBar } from "./intake-action-bar";
import { DomainSelect, LinkedJobPicker, CategoryServicePicker } from "./project-fields";

export type IntakePrefill = {
  customer: CustomerOption;
  linkedJob: { id: string; code: string };
  categoryIds?: string[];
};

/** Fields the form renders an error next to; anything else goes to the form-level alert. */
const SHOWN = /^(customerId|title|categoryIds|serviceIds|description|deadline|domainId|linkedJobId)$/;

/** Stored drafts at mount (see draft-store): never throws when storage is unavailable. */
function openStored(key: string): { offer: StoredDraft | null; work: IntakeDraft | null } {
  try {
    return openDrafts(localStorage, key);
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
 * "Nuovo progetto": Cliente · Progetto, with draft autosave in localStorage and a sticky
 * action bar on mobile.
 */
export function IntakeForm({
  catalog,
  userId,
  prefill,
}: {
  /** Active categories with their services (the picker). */
  catalog: CategoryRow[];
  /** Current user: drafts are stored per user. */
  userId: string;
  prefill?: IntakePrefill;
}) {
  // Remount once hydrated so the stored draft can be read in a state initializer
  // (the server render never sees localStorage).
  const hydrated = useHydrated();
  return (
    <IntakeFormInner key={hydrated ? "client" : "server"} hydrated={hydrated} catalog={catalog} userId={userId} prefill={prefill} />
  );
}

function IntakeFormInner({
  hydrated,
  catalog,
  userId,
  prefill,
}: {
  hydrated: boolean;
  catalog: CategoryRow[];
  userId: string;
  prefill?: IntakePrefill;
}) {
  const storageKey = draftKey(userId);
  const router = useRouter();
  const t = useT(customersIntake);
  const locale = useLocale();
  const formRef = useRef<HTMLFormElement>(null);
  // A stored draft is offered even with a ?da= prefill and is never replaced before the user
  // chooses; work typed meanwhile lives in its own key and is restored after a reload. With a
  // prefill the prefill wins over that restored work (the link was opened on purpose).
  const [stored] = useState(() => (hydrated ? openStored(storageKey) : { offer: null, work: null }));
  const [offer, setOffer] = useState<StoredDraft | null>(stored.offer);
  const [draft, setDraft] = useState<IntakeDraft>(() => (stored.work && !prefill ? stored.work : emptyDraft(prefill)));
  const [errors, setErrors] = useState<FieldErrors>({});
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
    const local = Object.fromEntries(Object.entries(validateDraft(draft)).map(([k, m]) => [k, localizeMessage(m, locale)]));
    if (Object.keys(local).length) {
      showErrors(local);
      toast.error(t("form.checkFields"));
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
        toast.success(t("form.created", { code: r.code }));
        router.push(r.url);
        return;
      }
      showErrors({ ...r.fieldErrors }, r.formError);
      toast.error(r.formError ?? t("form.checkFields"));
    } catch {
      flushSync(() => setFormError(t("form.connection")));
      alertRef.current?.focus();
      toast.error(t("form.connectionToast"));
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
      className="mx-auto grid max-w-3xl gap-4 pb-24 md:gap-6 md:pb-0"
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

      <Section n={1} title={t("form.sectionCustomer")}>
        <CustomerPicker
          value={draft.customer}
          onChange={(c) =>
            // a link and a domain belong to that customer: changing customer drops them (incl. the ?da= prefill)
            update(
              (d) => {
                const same = !!c && c.id === d.customer?.id;
                return { ...d, customer: c, linkedJob: same ? d.linkedJob : null, domain: same ? d.domain : null };
              },
              ["customerId", "linkedJobId", "domainId"],
            )
          }
          error={errors.customerId}
        />
      </Section>

      <Section n={2} title={t("form.sectionProject")}>
        <Field data-invalid={!!errors.title || undefined}>
          <FieldLabel htmlFor="title">{t("form.title")}</FieldLabel>
          <Input
            id="title"
            value={draft.title}
            onChange={(e) => set("title", e.target.value, ["title"])}
            maxLength={TITLE_MAX}
            autoComplete="off"
            aria-invalid={!!errors.title || undefined}
            aria-describedby={errors.title ? "title-error" : undefined}
            placeholder={t("form.titlePlaceholder")}
            className="h-11 text-base md:h-9 md:text-sm"
          />
          <FieldError id="title-error">{errors.title}</FieldError>
        </Field>

        <CategoryServicePicker
          catalog={catalog}
          categoryIds={draft.categoryIds}
          serviceIds={draft.serviceIds}
          onChange={(categoryIds, serviceIds) => update((d) => ({ ...d, categoryIds, serviceIds }), ["categoryIds", "serviceIds"])}
          error={errors.categoryIds ?? errors.serviceIds}
        />

        <Field data-invalid={!!errors.description || undefined}>
          <FieldLabel htmlFor="description">{t("form.brief")}</FieldLabel>
          <Textarea
            id="description"
            value={draft.description}
            onChange={(e) => set("description", e.target.value, ["description"])}
            aria-invalid={!!errors.description || undefined}
            aria-describedby={errors.description ? "description-error" : "description-hint"}
            rows={5}
            className="min-h-28 text-base md:text-sm"
          />
          <FieldDescription id="description-hint">{t("form.briefHint")}</FieldDescription>
          <FieldError id="description-error">{errors.description}</FieldError>
        </Field>

        <div className="grid gap-4 md:grid-cols-2">
          <Segmented
            id="urgency"
            label={t("form.urgency")}
            value={draft.urgency}
            options={URGENCY_OPTIONS.map((o) => ({ key: o.key, label: t(`urgency.${o.key}`) }))}
            onChange={(v) => set("urgency", v)}
            itemClass={(k) => URGENCY_ON[k]}
          />
          <Field data-invalid={!!errors.deadline || undefined}>
            <FieldLabel htmlFor="deadline">{t("form.deadline")}</FieldLabel>
            <Input
              id="deadline"
              type="date"
              value={draft.deadline}
              onChange={(e) => set("deadline", e.target.value, ["deadline"])}
              aria-invalid={!!errors.deadline || undefined}
              aria-describedby={errors.deadline ? "deadline-error" : undefined}
              className="h-11 md:h-9"
            />
            <FieldError id="deadline-error">{errors.deadline}</FieldError>
          </Field>
        </div>

        <DomainSelect
          customerId={draft.customer?.id ?? null}
          value={draft.domain}
          onChange={(d) => set("domain", d, ["domainId"])}
          error={errors.domainId}
        />
        <LinkedJobPicker
          customerId={draft.customer?.id ?? null}
          value={draft.linkedJob}
          onChange={(j) => set("linkedJob", j, ["linkedJobId"])}
          error={errors.linkedJobId}
        />
      </Section>

      {formError && (
        <Alert ref={alertRef} variant="destructive" tabIndex={-1} className="outline-none focus-visible:ring-[3px] focus-visible:ring-destructive/30">
          <AlertTitle>{t("form.notCreated")}</AlertTitle>
          <AlertDescription>{formError}</AlertDescription>
        </Alert>
      )}

      <IntakeActionBar pending={pending} disabled={disabled} submit={(after) => void submit(after)} />
    </form>
  );
}
