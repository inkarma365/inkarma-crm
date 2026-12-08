"use client";

import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import type { MailboxColor } from "@/domain/mail/types";
import { MAIL_LIMITS } from "@/domain/mail/validation";
import { CheckRow, CONTROL, FormField } from "./fields";
import { StampPicker } from "./stamp-picker";

export type IdentityDraft = {
  name: string;
  color: MailboxColor;
  monogram: string;
  displayName: string;
  signature: string;
  purpose: string;
};

export const PURPOSE_EXAMPLE =
  "Riceve fatture fornitori e richieste di pagamento dei clienti. Rispondere solo per conferme di pagamento o richieste di documenti.";

/** Name, stamp, sender name, signature and purpose of a mailbox. */
export function IdentityFields({ value, onChange }: { value: IdentityDraft; onChange: (patch: Partial<IdentityDraft>) => void }) {
  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <FormField label="Nome della casella" hint="Come la chiamate: «Amministrazione», «Supporto».">
          {(id, d) => <Input id={id} aria-describedby={d} className={CONTROL} maxLength={MAIL_LIMITS.accountName} value={value.name} onChange={(e) => onChange({ name: e.target.value })} />}
        </FormField>
        <FormField label="Nome del mittente" hint="Quello che legge chi riceve le vostre email.">
          {(id, d) => (
            <Input id={id} aria-describedby={d} className={CONTROL} maxLength={MAIL_LIMITS.displayName} value={value.displayName} onChange={(e) => onChange({ displayName: e.target.value })} />
          )}
        </FormField>
      </div>
      <StampPicker
        name={value.name}
        color={value.color}
        monogram={value.monogram}
        onColor={(color) => onChange({ color })}
        onMonogram={(monogram) => onChange({ monogram })}
      />
      <FormField label="Scopo della casella" hint={`L'assistente lo legge prima di ogni email. Esempio: «${PURPOSE_EXAMPLE}»`}>
        {(id, d) => <Textarea id={id} aria-describedby={d} rows={3} maxLength={MAIL_LIMITS.purpose} value={value.purpose} onChange={(e) => onChange({ purpose: e.target.value })} />}
      </FormField>
      <FormField label="Firma" hint="Il CRM la aggiunge sotto ogni email inviata.">
        {(id, d) => <Textarea id={id} aria-describedby={d} rows={4} maxLength={MAIL_LIMITS.signature} value={value.signature} onChange={(e) => onChange({ signature: e.target.value })} />}
      </FormField>
    </div>
  );
}

export type Person = { id: string; name: string; email: string };

/** Which operators see the mailbox (administrators always do). */
export function AccessFields({
  operators,
  selected,
  onChange,
}: {
  operators: Person[];
  selected: string[];
  onChange: (ids: string[]) => void;
}) {
  return (
    <fieldset>
      <legend className="mb-1 text-sm font-medium">Utenti con accesso</legend>
      <p className="mb-1 text-xs text-muted-foreground">Gli amministratori vedono tutte le caselle.</p>
      {operators.length === 0 && <p className="text-sm text-muted-foreground">Non ci sono operatori attivi.</p>}
      {operators.map((p) => (
        <CheckRow
          key={p.id}
          label={p.name}
          hint={p.email}
          checked={selected.includes(p.id)}
          onChange={(on) => onChange(on ? [...selected, p.id] : selected.filter((id) => id !== p.id))}
        />
      ))}
    </fieldset>
  );
}
