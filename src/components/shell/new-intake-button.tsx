"use client";

import { Plus } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { SidebarMenuButton } from "@/components/ui/sidebar";
import { WORKSPACES, type Workspace } from "@/domain/catalog";
import { WS_DOT } from "./nav-items";

const LABEL = "Nuovo progetto";
const WS_KEYS = Object.keys(WORKSPACES) as Workspace[];

/** Desktop: primary button at the top of the sidebar, opens a small work-line menu. */
export function NewIntakeSidebarButton() {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <SidebarMenuButton
          tooltip={LABEL}
          className="h-10 justify-center bg-brand font-medium text-brand-foreground hover:bg-brand/90 hover:text-brand-foreground active:bg-brand/90 active:text-brand-foreground group-data-[collapsible=icon]:justify-center data-[state=open]:bg-brand/90 data-[state=open]:text-brand-foreground"
        >
          <Plus />
          <span>{LABEL}</span>
        </SidebarMenuButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent side="right" align="start" className="min-w-52">
        <DropdownMenuLabel className="text-xs text-muted-foreground">Quale linea?</DropdownMenuLabel>
        {WS_KEYS.map((ws) => (
          <DropdownMenuItem key={ws} asChild>
            <Link href={`/w/${ws}/nuova`}>
              <span className={`size-2 rounded-full ${WS_DOT[ws]}`} aria-hidden />
              {WORKSPACES[ws].label}
            </Link>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Mobile: raised round button in the middle of the bottom bar, opens a bottom sheet. */
export function NewIntakeFab() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        aria-label={LABEL}
        onClick={() => setOpen(true)}
        className="-mt-6 flex size-14 items-center justify-center justify-self-center rounded-full bg-brand text-brand-foreground shadow-lg ring-4 ring-background transition-transform active:scale-95"
      >
        <Plus className="size-7" />
      </button>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent side="bottom" className="gap-0 pb-[max(1rem,env(safe-area-inset-bottom))]">
          <SheetHeader>
            <SheetTitle>{LABEL}</SheetTitle>
            <SheetDescription>Scegli la linea di lavoro.</SheetDescription>
          </SheetHeader>
          <div className="grid gap-2 px-4 pb-2">
            {WS_KEYS.map((ws) => (
              <Button key={ws} asChild variant="outline" className="h-14 justify-start gap-3 text-base">
                <Link href={`/w/${ws}/nuova`} onClick={() => setOpen(false)}>
                  <span className={`size-3 rounded-full ${WS_DOT[ws]}`} aria-hidden />
                  {WORKSPACES[ws].label}
                </Link>
              </Button>
            ))}
          </div>
        </SheetContent>
      </Sheet>
    </>
  );
}
