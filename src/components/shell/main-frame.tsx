"use client";

import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";

/** The mail client fills the window; its settings and every other page keep the normal column. */
export function isFullBleed(pathname: string): boolean {
  const under = (base: string) => pathname === base || pathname.startsWith(`${base}/`);
  return under("/posta") && !under("/posta/impostazioni") && !under("/posta/iscrizioni");
}

export function MainFrame({ children }: { children: React.ReactNode }) {
  const full = isFullBleed(usePathname());
  return (
    <main
      id="contenuto"
      tabIndex={-1}
      className={cn(
        "w-full outline-none",
        full
          ? // 3.5rem: the top bar above and, on phones, the bottom navigation below
            "h-[calc(100dvh-3.5rem)] overflow-x-hidden overflow-y-auto pb-[calc(3.5rem+env(safe-area-inset-bottom))] md:pb-0"
          : "mx-auto max-w-6xl flex-1 px-4 pt-5 pb-[calc(5.5rem+env(safe-area-inset-bottom))] md:px-8 md:pt-2 md:pb-10",
      )}
    >
      {children}
    </main>
  );
}
