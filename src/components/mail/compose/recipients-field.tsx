"use client";

import { X } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { displayName, formatMailAddress } from "@/domain/mail/addresses";
import type { Address } from "@/domain/mail/types";
import { useT } from "@/i18n/client";
import mailCompose from "@/i18n/messages/mail-compose";
import { cn } from "@/lib/utils";
import { commitRecipients } from "./recipients";

type Suggestion = Address & { source: "cliente" | "posta" };

/**
 * Chips plus a combobox fed by `GET /api/posta/destinatari`. Enter, comma, semicolon, Tab or leaving
 * the field turn the text into a recipient; what is not an address stays and is reported.
 */
export function RecipientsField({
  label,
  value,
  onChange,
  onInvalid,
  disabled,
  autoFocus,
}: {
  label: string;
  value: Address[];
  onChange: (list: Address[]) => void;
  onInvalid: (text: string | null) => void;
  disabled?: boolean;
  autoFocus?: boolean;
}) {
  const t = useT(mailCompose);
  const id = useId();
  const [text, setText] = useState("");
  const [invalid, setInvalid] = useState(false);
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<Suggestion[]>([]);
  const [active, setActive] = useState(-1);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (autoFocus) inputRef.current?.focus();
  }, [autoFocus]);

  const query = text.trim();
  useEffect(() => {
    if (query.length < 2) return;
    const abort = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(`/api/posta/destinatari?q=${encodeURIComponent(query)}`, { signal: abort.signal });
        if (!res.ok) return;
        const data = (await res.json()) as { items: Suggestion[] };
        setItems(data.items);
        setActive(-1);
      } catch {
        // no suggestions: the address can still be typed in full
      }
    }, 200);
    return () => {
      clearTimeout(timer);
      abort.abort();
    };
  }, [query]);

  const shown = open && query.length >= 2 ? items.filter((s) => !value.some((a) => a.address === s.address)) : [];

  function commit(input: string) {
    const result = commitRecipients(value, input);
    if (result.list !== value) onChange(result.list);
    setText(result.rest);
    setInvalid(!!result.rest);
    onInvalid(result.rest || null);
    setOpen(false);
  }

  function pick(s: Suggestion) {
    onChange([...value, { name: s.name, address: s.address }]);
    setText("");
    setInvalid(false);
    onInvalid(null);
    setOpen(false);
    inputRef.current?.focus();
  }

  return (
    <div className="flex min-h-11 items-start gap-2.5 py-1.5">
      <label htmlFor={id} className="w-14 shrink-0 pt-1.5 text-muted-foreground">
        {label}
      </label>
      <div className="relative min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-1.5">
          {value.map((a) => (
            <span
              key={a.address}
              title={formatMailAddress(a)}
              className="inline-flex max-w-full items-center gap-1 rounded-full bg-muted py-0.5 pr-1 pl-2.5"
            >
              <span className="truncate">{displayName(a)}</span>
              {a.name && <span className="sr-only">{a.address}</span>}
              {!disabled && (
                <button
                  type="button"
                  aria-label={t("recipients.remove", { address: a.address, label })}
                  onClick={() => onChange(value.filter((x) => x.address !== a.address))}
                  className="grid size-6 place-items-center rounded-full outline-none hover:bg-background focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <X aria-hidden className="size-3.5" />
                </button>
              )}
            </span>
          ))}
          <input
            ref={inputRef}
            id={id}
            type="text"
            inputMode="email"
            autoComplete="off"
            spellCheck={false}
            role="combobox"
            aria-expanded={shown.length > 0}
            aria-controls={`${id}-list`}
            aria-activedescendant={active >= 0 && shown[active] ? `${id}-${active}` : undefined}
            aria-invalid={invalid || undefined}
            aria-describedby={invalid ? `${id}-error` : undefined}
            readOnly={disabled}
            value={text}
            onChange={(e) => {
              const next = e.target.value;
              setText(next);
              setInvalid(false);
              onInvalid(null);
              setOpen(true);
              setActive(-1);
            }}
            onPaste={(e) => {
              const pasted = e.clipboardData.getData("text");
              if (!/[,;\n]/.test(pasted)) return;
              e.preventDefault();
              commit(text + pasted);
            }}
            onBlur={() => (text.trim() ? commit(text) : setOpen(false))}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown" && shown.length) {
                e.preventDefault();
                setActive((active + 1) % shown.length);
              } else if (e.key === "ArrowUp" && shown.length) {
                e.preventDefault();
                setActive(active <= 0 ? shown.length - 1 : active - 1);
              } else if (e.key === "Escape" && shown.length) {
                e.preventDefault();
                setOpen(false);
              } else if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                // commit first, then let the shortcut reach the composer
                if (text.trim()) commit(text);
              } else if (e.key === "Enter" || e.key === "," || e.key === ";") {
                // a comma may be part of a quoted name («"Rossi, Mario" <…>»)
                if (e.key !== "Enter" && (text.match(/"/g)?.length ?? 0) % 2 === 1) return;
                e.preventDefault();
                if (active >= 0 && shown[active]) pick(shown[active]);
                else if (text.trim()) commit(text);
              } else if (e.key === "Tab" && active >= 0 && shown[active]) {
                pick(shown[active]);
              } else if (e.key === "Backspace" && !text && value.length && !disabled) {
                onChange(value.slice(0, -1));
              }
            }}
            className="h-8 min-w-40 flex-1 rounded-md bg-transparent px-1 outline-none focus-visible:ring-2 focus-visible:ring-ring"
          />
        </div>
        {invalid && (
          <p id={`${id}-error`} className="mt-1 text-xs text-destructive">
            {t("recipients.invalid", { text })}
          </p>
        )}
        <ul
          id={`${id}-list`}
          role="listbox"
          aria-label={t("recipients.suggestions", { label })}
          className={cn(
            "absolute top-full left-0 z-20 mt-1 max-h-60 w-full max-w-md overflow-y-auto rounded-lg bg-popover p-1 text-popover-foreground shadow-md ring-1 ring-foreground/10",
            !shown.length && "hidden",
          )}
        >
          {shown.map((s, i) => (
            <li
              key={s.address}
              id={`${id}-${i}`}
              role="option"
              aria-selected={i === active}
              // mousedown, not click: the input's blur would commit the half-typed text first
              onMouseDown={(e) => {
                e.preventDefault();
                pick(s);
              }}
              className={cn("flex cursor-pointer items-baseline gap-2 rounded-md px-2 py-2 hover:bg-accent", i === active && "bg-accent")}
            >
              <span className="min-w-0 flex-1 truncate">
                {s.name && <span className="font-medium">{s.name} </span>}
                <span className="text-muted-foreground">{s.address}</span>
              </span>
              {s.source === "cliente" && <span className="text-xs text-muted-foreground">{t("recipients.customer")}</span>}
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
