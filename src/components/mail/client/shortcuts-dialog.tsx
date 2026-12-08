"use client";

import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { SHORTCUT_HELP } from "./keyboard";

export function ShortcutsDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Scorciatoie da tastiera</DialogTitle>
          <DialogDescription>Funzionano quando non stai scrivendo in un campo.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-5 sm:grid-cols-3">
          {SHORTCUT_HELP.map((section) => (
            <section key={section.group}>
              <h3 className="mb-2 text-sm font-semibold">{section.group}</h3>
              <dl className="space-y-1.5 text-sm">
                {section.items.map((item) => (
                  <div key={item.label} className="flex items-start justify-between gap-3">
                    <dt className="text-muted-foreground">{item.label}</dt>
                    <dd className="flex shrink-0 items-center gap-1">
                      {item.keys.map((key, i) =>
                        key === "poi" ? (
                          <span key={i} className="text-xs text-muted-foreground">
                            poi
                          </span>
                        ) : (
                          <kbd key={i} className="min-w-6 rounded border bg-muted px-1.5 text-center font-mono text-xs">
                            {key}
                          </kbd>
                        ),
                      )}
                    </dd>
                  </div>
                ))}
              </dl>
            </section>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}
