"use client";

import { Globe, LifeBuoy, Loader2, Search, User } from "lucide-react";
import { useRouter } from "next/navigation";
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { StatusBadge } from "@/components/job/status-badge";
import {
  Command,
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { displayDomainName } from "@/domain/domain-name";
import { projectHref } from "@/domain/paths";
import { useHydrated } from "@/hooks/use-hydrated";
import { guardedNavigate } from "@/lib/nav-guard";
import { cn } from "@/lib/utils";
import type { SearchResult } from "@/server/search";
import { categoryColorClass } from "@/domain/categories";
import { useT } from "@/i18n/client";
import shellNav from "@/i18n/messages/shell-nav";
import labels from "@/i18n/messages/labels";
import calendarDomain from "@/i18n/messages/calendar-domain";

const OpenSearch = createContext<() => void>(() => {});

const EMPTY: SearchResult = { jobs: [], customers: [] };

/**
 * Global search (⌘K / Ctrl+K, or the header buttons). One dialog for the whole app shell;
 * triggers call `useOpenSearch()`. Renders a `data-hydrated` marker once interactive.
 */
export function SearchProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const hydrated = useHydrated();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() === "k" && (e.metaKey || e.ctrlKey) && !e.altKey) {
        e.preventDefault();
        setOpen((o) => !o);
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  return (
    <OpenSearch.Provider value={() => setOpen(true)}>
      {children}
      <span hidden data-hydrated={hydrated} />
      {open && <SearchDialog onClose={() => setOpen(false)} />}
    </OpenSearch.Provider>
  );
}

export const useOpenSearch = () => useContext(OpenSearch);

function SearchDialog({ onClose }: { onClose: () => void }) {
  const tx = useT(shellNav);
  const tl = useT(labels);
  const td = useT(calendarDomain);
  const router = useRouter();
  const [q, setQ] = useState("");
  const [result, setResult] = useState<{ q: string; data: SearchResult }>({ q: "", data: EMPTY });
  const term = q.trim();
  const loading = term.length >= 2 && result.q !== term;

  useEffect(() => {
    if (term.length < 2) return;
    const ctrl = new AbortController();
    const t = setTimeout(() => {
      fetch(`/api/search?q=${encodeURIComponent(term)}`, { signal: ctrl.signal, cache: "no-store" })
        .then((res) => (res.ok ? (res.json() as Promise<SearchResult>) : EMPTY))
        .then((data) => setResult({ q: term, data }))
        .catch((e: unknown) => {
          if ((e as Error)?.name !== "AbortError") setResult({ q: term, data: EMPTY });
        });
    }, 180);
    // a newer keystroke cancels the pending/in-flight request (no stale results)
    return () => {
      clearTimeout(t);
      ctrl.abort();
    };
  }, [term]);

  const go = (href: string) => {
    onClose();
    guardedNavigate(() => router.push(href)); // a page with unsaved changes asks first
  };
  const data = term.length >= 2 && result.q === term ? result.data : EMPTY;

  return (
    <CommandDialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={tx("search.title")}
      description={tx("search.description")}
      className="top-4 sm:top-1/4"
    >
      {/* results come from the server already ranked: no client-side filtering */}
      <Command shouldFilter={false}>
        <CommandInput
          value={q}
          onValueChange={setQ}
          placeholder={tx("search.placeholder")}
          autoCapitalize="off"
          autoCorrect="off"
          enterKeyHint="go"
          spellCheck={false}
        />
        <CommandList className="max-h-[min(60dvh,26rem)]">
          {term.length < 2 ? (
            <p className="px-3 py-6 text-center text-sm text-muted-foreground">{tx("search.minChars")}</p>
          ) : loading ? (
            <p className="flex items-center justify-center gap-2 px-3 py-6 text-sm text-muted-foreground">
              <Loader2 className="size-4 animate-spin" aria-hidden /> {tx("search.loading")}
            </p>
          ) : (
            <CommandEmpty>{tx("search.noResults", { term })}</CommandEmpty>
          )}
          {data.jobs.length > 0 && (
            <CommandGroup heading={tx("search.jobs")}>
              {data.jobs.map((j) => (
                <CommandItem key={j.id} value={`job-${j.id}`} onSelect={() => go(projectHref(j.id))} className="min-h-11 gap-3">
                  <span className={cn("size-2 shrink-0 rounded-full", categoryColorClass(j.categories[0]?.color).dot)} aria-hidden />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">
                      <span className="font-mono">{j.code}</span> — {j.title}
                    </span>
                    <span className="block truncate text-xs text-muted-foreground">{j.customer}</span>
                  </span>
                  <StatusBadge status={j.status} className="hidden h-5 px-2 sm:inline-flex" labelText={tl(`status.${j.status}`)} />
                </CommandItem>
              ))}
            </CommandGroup>
          )}
          {data.customers.length > 0 && (
            <CommandGroup heading={tx("search.customers")}>
              {data.customers.map((c) => (
                <CommandItem key={c.id} value={`customer-${c.id}`} onSelect={() => go(`/clienti/${c.id}`)} className="min-h-11 gap-3">
                  <User className="size-4 text-muted-foreground" aria-hidden />
                  <span className="truncate">{c.name}</span>
                </CommandItem>
              ))}
            </CommandGroup>
          )}
          {data.tickets && data.tickets.length > 0 && (
            <CommandGroup heading={tx("search.tickets")}>
              {data.tickets.map((t) => (
                <CommandItem key={t.id} value={`ticket-${t.id}`} onSelect={() => go(`/assistenza/${t.code}`)} className="min-h-11 gap-3">
                  <LifeBuoy className="size-4 text-muted-foreground" aria-hidden />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">
                      <span className="font-mono">{t.code}</span> — {t.subject}
                    </span>
                    <span className="block truncate text-xs text-muted-foreground">{t.requester}</span>
                  </span>
                </CommandItem>
              ))}
            </CommandGroup>
          )}
          {data.domains && data.domains.length > 0 && (
            <CommandGroup heading={tx("search.domains")}>
              {data.domains.map((d) => (
                <CommandItem key={d.id} value={`domain-${d.id}`} onSelect={() => go(`/domini/${d.id}`)} className="min-h-11 gap-3">
                  <Globe className="size-4 text-muted-foreground" aria-hidden />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">{displayDomainName(d.name)}</span>
                    <span className="block truncate text-xs text-muted-foreground">{d.customer ?? td("noCustomer")}</span>
                  </span>
                </CommandItem>
              ))}
            </CommandGroup>
          )}
        </CommandList>
      </Command>
    </CommandDialog>
  );
}

/** Desktop header search field (opens the dialog). */
export function SearchBarButton() {
  const tx = useT(shellNav);
  const open = useOpenSearch();
  return (
    <button
      type="button"
      onClick={open}
      className="flex h-9 w-full max-w-sm items-center gap-2 rounded-md border bg-muted/40 px-3 text-sm text-muted-foreground transition-colors hover:bg-muted"
    >
      <Search className="size-4" aria-hidden />
      <span className="flex-1 text-left">{tx("search.barPlaceholder")}</span>
      <kbd className="rounded border bg-background px-1.5 font-mono text-[11px]">Ctrl K</kbd>
    </button>
  );
}

/** Mobile top bar icon. */
export function SearchIconButton() {
  const tx = useT(shellNav);
  const open = useOpenSearch();
  return (
    <button
      type="button"
      aria-label={tx("search.title")}
      onClick={open}
      className="flex size-11 items-center justify-center rounded-full text-muted-foreground hover:text-foreground"
    >
      <Search className="size-5" aria-hidden />
    </button>
  );
}
