"use client";

import { ArrowUpDown, CircleHelp, ListFilter, Search, X } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState, type RefObject } from "react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { CATEGORIES, type Category } from "@/domain/mail/types";
import { useT } from "@/i18n/client";
import labels from "@/i18n/messages/labels";
import mailClient from "@/i18n/messages/mail-client";
import type { AccountCount } from "@/server/mail/queries";
import {
  SEARCH_OPERATORS,
  categoryOfSearch,
  hasSearchToken,
  scopeHref,
  setSearchCategory,
  toggleSearchToken,
  type MailSort,
} from "./url-state";

const DEBOUNCE_MS = 350;
const ICON = "size-11 shrink-0 md:size-8";

export function SearchBox({
  q,
  sort,
  accounts,
  inputRef,
  onSearch,
  onSort,
}: {
  q: string;
  sort: MailSort;
  accounts: AccountCount[];
  inputRef: RefObject<HTMLInputElement | null>;
  onSearch: (q: string) => void;
  onSort: (sort: MailSort) => void;
}) {
  const t = useT(mailClient);
  const tl = useT(labels);
  const [text, setText] = useState(q);
  /** What this box last sent to the URL, and the URL value it last saw. */
  const [sent, setSent] = useState(q);
  const [seen, setSeen] = useState(q);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  if (q !== seen) {
    setSeen(q);
    // changed elsewhere (back button): show it; our own changes keep what is being typed
    if (q !== sent) {
      setSent(q);
      setText(q);
    }
  }
  useEffect(() => () => clearTimeout(timer.current), []);

  const send = (value: string) => {
    clearTimeout(timer.current);
    // an empty search is no search
    const next = value.trim() ? value : "";
    setSent(next);
    onSearch(next);
  };
  const set = (value: string) => {
    setText(value);
    send(value);
  };
  const type = (value: string) => {
    setText(value);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => send(value), DEBOUNCE_MS);
  };

  const category = categoryOfSearch(text) ?? "";

  return (
    <form
      role="search"
      className="flex items-center gap-1"
      onSubmit={(e) => {
        e.preventDefault();
        send(text);
      }}
    >
      <div className="relative min-w-0 flex-1">
        <Search aria-hidden className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          ref={inputRef}
          type="search"
          aria-label={t("search.aria")}
          placeholder={t("search.placeholder")}
          value={text}
          onChange={(e) => type(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== "Escape") return;
            e.preventDefault();
            if (text) set("");
            else e.currentTarget.blur();
          }}
          className="h-11 pr-9 pl-8 md:h-8 [&::-webkit-search-cancel-button]:hidden"
        />
        {text && (
          <button
            type="button"
            onClick={() => {
              set("");
              inputRef.current?.focus();
            }}
            aria-label={t("search.clear")}
            className="absolute top-1/2 right-1 grid size-9 -translate-y-1/2 place-items-center rounded-md text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring md:size-6"
          >
            <X aria-hidden className="size-4" />
          </button>
        )}
      </div>

      <Popover>
        <PopoverTrigger asChild>
          <Button type="button" variant="ghost" size="icon" className={`${ICON} hidden md:inline-flex`} aria-label={t("search.howTo")}>
            <CircleHelp aria-hidden />
          </Button>
        </PopoverTrigger>
        <PopoverContent align="end" className="w-72 text-sm">
          <p className="mb-2 font-medium">{t("search.tips")}</p>
          <dl className="space-y-1">
            {SEARCH_OPERATORS.map((o) => (
              <div key={o.token} className="flex gap-3">
                <dt className="w-28 shrink-0 font-mono text-xs leading-5">{o.token}</dt>
                <dd className="text-muted-foreground">{t(`search.operators.${o.help}`)}</dd>
              </div>
            ))}
          </dl>
        </PopoverContent>
      </Popover>

      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button type="button" variant="ghost" size="icon" className={ICON} aria-label={t("search.filters")} title={t("search.filters")}>
            <ListFilter aria-hidden />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-56">
          <DropdownMenuCheckboxItem checked={hasSearchToken(text, "è:nonletta")} onCheckedChange={() => set(toggleSearchToken(text, "è:nonletta"))}>
            {t("search.onlyUnread")}
          </DropdownMenuCheckboxItem>
          <DropdownMenuCheckboxItem checked={hasSearchToken(text, "ha:allegati")} onCheckedChange={() => set(toggleSearchToken(text, "ha:allegati"))}>
            {t("search.withAttachments")}
          </DropdownMenuCheckboxItem>
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>{t("search.category")}</DropdownMenuSubTrigger>
            <DropdownMenuSubContent className="w-48">
              <DropdownMenuRadioGroup value={category} onValueChange={(value) => set(setSearchCategory(text, (value || null) as Category | null))}>
                <DropdownMenuRadioItem value="">{t("search.allCategories")}</DropdownMenuRadioItem>
                {CATEGORIES.map((c) => (
                  <DropdownMenuRadioItem key={c} value={c}>
                    {tl(`mail.category.${c}`)}
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            </DropdownMenuSubContent>
          </DropdownMenuSub>
          {accounts.length > 1 && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuLabel>{t("search.mailbox")}</DropdownMenuLabel>
              {accounts.map((a) => (
                <DropdownMenuItem key={a.id} asChild>
                  <Link href={scopeHref({ kind: "account", accountId: a.id, folderId: null })}>{a.name}</Link>
                </DropdownMenuItem>
              ))}
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>

      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className={ICON}
            aria-label={t("search.sortAria", { sort: t(sort === "importanza" ? "search.importanceLower" : "search.dateLower") })}
            title={t("search.sortTitle", { sort: t(sort === "importanza" ? "search.importanceLower" : "search.dateLower") })}
          >
            <ArrowUpDown aria-hidden />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-52">
          <DropdownMenuLabel>{t("search.sortBy")}</DropdownMenuLabel>
          <DropdownMenuRadioGroup value={sort} onValueChange={(v) => onSort(v as MailSort)}>
            <DropdownMenuRadioItem value="data">{t("search.date")}</DropdownMenuRadioItem>
            <DropdownMenuRadioItem value="importanza">{t("search.importance")}</DropdownMenuRadioItem>
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    </form>
  );
}
