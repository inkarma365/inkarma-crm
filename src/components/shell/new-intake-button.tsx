"use client";

import { Plus } from "lucide-react";
import Link from "next/link";
import { SidebarMenuButton } from "@/components/ui/sidebar";

const LABEL = "Nuovo progetto";
const HREF = "/progetti/nuovo";

/** Desktop: primary button at the top of the sidebar, a direct link to the intake form. */
export function NewIntakeSidebarButton() {
  return (
    <SidebarMenuButton
      asChild
      tooltip={LABEL}
      className="h-10 justify-center bg-brand font-medium text-brand-foreground hover:bg-brand/90 hover:text-brand-foreground active:bg-brand/90 active:text-brand-foreground group-data-[collapsible=icon]:justify-center"
    >
      <Link href={HREF}>
        <Plus />
        <span>{LABEL}</span>
      </Link>
    </SidebarMenuButton>
  );
}

/** Mobile: raised round button in the middle of the bottom bar. */
export function NewIntakeFab() {
  return (
    <Link
      href={HREF}
      aria-label={LABEL}
      className="-mt-6 flex size-14 items-center justify-center justify-self-center rounded-full bg-brand text-brand-foreground shadow-lg ring-4 ring-background transition-transform active:scale-95"
    >
      <Plus className="size-7" />
    </Link>
  );
}
