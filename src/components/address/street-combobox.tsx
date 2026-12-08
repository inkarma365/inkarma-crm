"use client";

import { Loader2, MapPin, PenLine } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { Input } from "@/components/ui/input";
import type { AddressParts } from "@/domain/address";
import { useT } from "@/i18n/client";
import customersAddress from "@/i18n/messages/customers-address";
import { cn } from "@/lib/utils";
import { GoogleAttribution } from "./google-attribution";
import { SuggestDisabledError, type AddressSuggestProvider } from "./places-suggest";

export type AddressSuggestion = { id: string; mainText: string; secondaryText: string };

export const SEARCH_MIN = 3;
export const SEARCH_DEBOUNCE_MS = 300;

type Search = { kind: "idle" } | { kind: "loading" } | { kind: "done"; items: AddressSuggestion[] };

/**
 * The "Via" input as an ARIA combobox over `suggest` (UX §2.4): searches from 3 characters, 300 ms
 * after the last key (at once on paste), only on what the operator types. Arrows move, Enter picks
 * and never submits the surrounding form, Esc closes the list and keeps the text. "Inserisci a
 * mano" is always the last option. On a failure a message, and the fields work as plain inputs.
 */
export function StreetCombobox({
  suggest,
  onPick,
  onType,
  onBlur,
  ...input
}: Omit<React.ComponentProps<typeof Input>, "onChange" | "onBlur"> & {
  suggest: AddressSuggestProvider;
  onType: (text: string) => void;
  onPick: (address: AddressParts) => void;
  onBlur: () => void;
}) {
  const uid = useId();
  const t = useT(customersAddress);
  const listId = `${uid}-list`;
  const optionId = (i: number) => `${uid}-option-${i}`;
  const [search, setSearch] = useState<Search>({ kind: "idle" });
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [resolving, setResolving] = useState(false);
  const [failed, setFailed] = useState(false);
  const [off, setOff] = useState(false);
  const [announce, setAnnounce] = useState("");
  const timer = useRef(0);
  const request = useRef<AbortController | null>(null);
  const pasted = useRef(false);
  const manual = useRef(false);

  const items = search.kind === "done" ? search.items : [];
  const options = items.length + 1; // + "Inserisci a mano"
  const shown = open && search.kind !== "idle" && !off;
  // options exist only once the answer is there: while "Cerco…" the keys do nothing
  const listed = shown && search.kind === "done";

  function stop() {
    window.clearTimeout(timer.current);
    request.current?.abort();
    request.current = null;
  }
  useEffect(() => stop, []);

  function close() {
    stop();
    setOpen(false);
    setActive(-1);
    setSearch({ kind: "idle" });
  }

  // Esc must close only the list: a surrounding dialog listens on the document (capture), so the
  // key is stopped one step earlier, on the window.
  useEffect(() => {
    if (!shown) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      close();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  });

  function type(text: string) {
    onType(text);
    const atOnce = pasted.current;
    pasted.current = false;
    if (!text.trim()) manual.current = false;
    const q = text.trim();
    if (off || manual.current || q.length < SEARCH_MIN) return close();
    stop();
    if (navigator.onLine === false) {
      close();
      setFailed(true);
      return;
    }
    setOpen(true);
    setActive(-1);
    timer.current = window.setTimeout(
      async () => {
        const controller = new AbortController();
        request.current = controller;
        setSearch((s) => (s.kind === "done" ? s : { kind: "loading" }));
        try {
          const found = await suggest.search(q, controller.signal);
          if (controller.signal.aborted) return;
          setFailed(false);
          setSearch({ kind: "done", items: found });
          setAnnounce(found.length === 0 ? t("combobox.nothing") : t.plural("combobox.found", found.length));
        } catch (e) {
          if (controller.signal.aborted) return;
          close();
          if (e instanceof SuggestDisabledError) setOff(true);
          else setFailed(true);
        }
      },
      atOnce ? 0 : SEARCH_DEBOUNCE_MS,
    );
  }

  async function choose(i: number) {
    const item = items[i];
    close();
    if (!item) {
      manual.current = true;
      suggest.reset?.();
      return;
    }
    const controller = new AbortController();
    request.current = controller;
    setResolving(true);
    try {
      const address = await suggest.resolve(item, controller.signal);
      if (controller.signal.aborted) return;
      setAnnounce(t("combobox.chosen", { address: [[address.street, address.number].filter(Boolean).join(" "), address.city].filter(Boolean).join(", ") }));
      onPick(address);
    } catch {
      if (!controller.signal.aborted) setFailed(true);
    } finally {
      setResolving(false);
    }
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Enter") {
      // never the form's submit (the intake would create the customer)
      e.preventDefault();
      e.stopPropagation();
      if (listed && active >= 0) void choose(active);
      return;
    }
    if ((e.key === "ArrowDown" || e.key === "ArrowUp") && listed) {
      e.preventDefault();
      const step = e.key === "ArrowDown" ? 1 : -1;
      setActive((a) => (a < 0 ? (step > 0 ? 0 : options - 1) : (a + step + options) % options));
    }
  }

  const optionProps = (i: number) => ({ id: optionId(i), active: active === i, onHover: () => setActive(i) });

  return (
    <>
      <div className="relative">
        <Input
          {...input}
          role={off ? undefined : "combobox"}
          aria-expanded={off ? undefined : shown}
          aria-controls={shown ? listId : undefined}
          aria-activedescendant={listed && active >= 0 ? optionId(active) : undefined}
          aria-autocomplete={off ? undefined : "list"}
          aria-busy={resolving || undefined}
          onChange={(e) => type(e.target.value)}
          onPaste={() => {
            pasted.current = true;
          }}
          onKeyDown={onKeyDown}
          onBlur={() => {
            if (!resolving) close();
            onBlur();
          }}
        />
        {resolving && <Loader2 className="absolute top-1/2 right-2 size-4 -translate-y-1/2 animate-spin text-muted-foreground" aria-hidden />}
        {shown && (
          // wider than the narrow "Via" column on phones: it spans the whole address grid
          <div className="absolute top-full left-0 z-50 mt-1 w-[min(24rem,calc(100vw-4rem))] overflow-hidden rounded-lg bg-popover text-popover-foreground shadow-md ring-1 ring-foreground/10">
            {search.kind === "loading" && (
              <p className="flex items-center gap-2 px-3 py-2 text-sm text-muted-foreground">
                <Loader2 className="size-4 animate-spin" aria-hidden />
                {t("combobox.loading")}
              </p>
            )}
            {search.kind === "done" && items.length === 0 && <p className="px-3 py-2 text-sm text-muted-foreground">{t("combobox.nothing")}</p>}
            <ul id={listId} role="listbox" aria-label={t("combobox.listLabel")} className="max-h-64 overflow-y-auto p-1">
              {items.map((s, i) => (
                <Option key={s.id} {...optionProps(i)} onChoose={() => void choose(i)}>
                  <MapPin className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                  <span className="grid min-w-0">
                    <span className="truncate font-medium">{s.mainText}</span>
                    {s.secondaryText && <span className="truncate text-xs text-muted-foreground">{s.secondaryText}</span>}
                  </span>
                </Option>
              ))}
              {search.kind === "done" && (
                <Option {...optionProps(items.length)} onChoose={() => void choose(items.length)}>
                  <PenLine className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                  {t("combobox.manual")}
                </Option>
              )}
            </ul>
            {items.length > 0 && <GoogleAttribution />}
          </div>
        )}
      </div>
      {failed && !off && <p className="text-xs text-muted-foreground">{t("combobox.unavailable")}</p>}
      <p className="sr-only" aria-live="polite">
        {announce}
      </p>
    </>
  );
}

function Option({ id, active, onHover, onChoose, children }: { id: string; active: boolean; onHover: () => void; onChoose: () => void; children: React.ReactNode }) {
  return (
    <li
      id={id}
      role="option"
      aria-selected={active}
      className={cn("flex min-h-11 cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-sm", active && "bg-muted")}
      // the input keeps the focus: blur would close the list before the click
      onMouseDown={(e) => e.preventDefault()}
      onMouseMove={onHover}
      onClick={onChoose}
    >
      {children}
    </li>
  );
}
