"use client";

import { Eye, EyeOff, X } from "lucide-react";
import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

/**
 * The stored password of a mailbox, like the CRM's `SecretField` but without showing any of its
 * characters. `value`: null = keep the stored one; a string = the replacement being typed.
 */
export function PasswordField({
  id,
  value,
  onChange,
  describedBy,
}: {
  id: string;
  value: string | null;
  onChange: (value: string | null) => void;
  describedBy?: string;
}) {
  const [shown, setShown] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  if (value === null) {
    return (
      <div className="flex min-w-0 items-center gap-2">
        <p id={id} aria-describedby={describedBy} className="flex h-11 min-w-0 flex-1 items-center rounded-lg border border-dashed bg-muted/30 px-3 text-sm md:h-9">
          Password salvata
        </p>
        <Button
          type="button"
          variant="outline"
          className="h-11 shrink-0 md:h-9"
          aria-label="Sostituisci la password"
          onClick={() => {
            setShown(false);
            onChange("");
            requestAnimationFrame(() => input.current?.focus());
          }}
        >
          Sostituisci
        </Button>
      </div>
    );
  }

  return (
    <div className="flex min-w-0 gap-2">
      <Input
        ref={input}
        id={id}
        type={shown ? "text" : "password"}
        className="h-11 min-w-0 flex-1 md:h-9"
        autoComplete="new-password"
        autoCapitalize="off"
        spellCheck={false}
        placeholder="Nuova password"
        aria-describedby={describedBy}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
      <Button type="button" variant="outline" className="size-11 shrink-0 md:size-9" aria-pressed={shown} aria-label="Mostra la password" onClick={() => setShown((s) => !s)}>
        {shown ? <EyeOff aria-hidden /> : <Eye aria-hidden />}
      </Button>
      <Button type="button" variant="ghost" className="size-11 shrink-0 md:size-9" aria-label="Annulla la sostituzione della password" onClick={() => onChange(null)}>
        <X aria-hidden />
      </Button>
    </div>
  );
}
