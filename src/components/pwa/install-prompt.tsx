"use client";

import { Share, SquarePlus } from "lucide-react";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import {
  INSTALL_DISMISS_KEY,
  installMode,
  isDismissed,
  isIos,
  isStandalone,
  safeStorage,
} from "@/lib/pwa";

/** Chromium's install event (not in lib.dom). */
type BeforeInstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
};

/** Focused screens with their own bottom action bar: the banner would cover it. */
const HIDDEN_ON = /^\/progetti\/nuovo$/;

/** iOS has no install event: the hint waits a moment so it does not pop up with the page. */
const IOS_DELAY_MS = 1500;

/**
 * Small dismissible install banner (mobile-first, above the bottom bar):
 * - Android/desktop Chromium: "Installa app" opens the native prompt (beforeinstallprompt);
 * - iOS Safari (not installed): "Come installare" opens a sheet with "Condividi → Aggiungi a Home"
 *   (on iOS, push notifications only work in the installed app).
 * "Non ora" hides it for 30 days. Nothing is shown when already installed (standalone) or under
 * automation (navigator.webdriver: it would cover the buttons e2e tests click).
 */
export function InstallPrompt() {
  const pathname = usePathname();
  const [deferred, setDeferred] = useState<BeforeInstallPromptEvent | null>(null);
  const [env, setEnv] = useState<{ standalone: boolean; ios: boolean; dismissed: boolean } | null>(null);
  const [iosReady, setIosReady] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);

  useEffect(() => {
    if (navigator.webdriver) return;
    const ios = isIos();
    // reading browser-only state after hydration (the server renders nothing)
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setEnv({ standalone: isStandalone(), ios, dismissed: isDismissed(safeStorage.get(INSTALL_DISMISS_KEY), Date.now()) });
    const onPrompt = (e: Event) => {
      e.preventDefault(); // keep Chrome's own mini-infobar away: we show our banner instead
      setDeferred(e as BeforeInstallPromptEvent);
    };
    const onInstalled = () => {
      setDeferred(null);
      setEnv((s) => (s ? { ...s, standalone: true } : s));
    };
    window.addEventListener("beforeinstallprompt", onPrompt);
    window.addEventListener("appinstalled", onInstalled);
    const timer = ios ? window.setTimeout(() => setIosReady(true), IOS_DELAY_MS) : undefined;
    return () => {
      window.removeEventListener("beforeinstallprompt", onPrompt);
      window.removeEventListener("appinstalled", onInstalled);
      window.clearTimeout(timer);
    };
  }, []);

  if (!env || HIDDEN_ON.test(pathname)) return null;
  const mode = installMode({ ...env, ios: env.ios && iosReady, canPrompt: deferred !== null });
  if (mode === "none" && !sheetOpen) return null;

  const dismiss = () => {
    safeStorage.set(INSTALL_DISMISS_KEY, String(Date.now()));
    setEnv((s) => (s ? { ...s, dismissed: true } : s));
  };

  const install = async () => {
    if (!deferred) return;
    setDeferred(null); // the event can be used only once
    try {
      await deferred.prompt();
      const { outcome } = await deferred.userChoice;
      if (outcome === "dismissed") dismiss();
    } catch {
      // prompt already used or blocked: nothing to do
    }
  };

  return (
    <>
      {mode !== "none" && (
        <section
          aria-label="Installa inKarma"
          className="fixed inset-x-3 bottom-[calc(5.5rem+env(safe-area-inset-bottom))] z-40 rounded-xl border bg-popover p-3 text-popover-foreground shadow-lg md:inset-x-auto md:right-6 md:bottom-6 md:w-96"
        >
          <div className="flex items-start gap-3">
            {/* eslint-disable-next-line @next/next/no-img-element -- static icon, images are unoptimized anyway */}
            <img src="/icons/192.png" alt="" width={40} height={40} className="size-10 shrink-0 rounded-lg" />
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold">Installa inKarma</p>
              <p className="mt-0.5 text-sm text-muted-foreground">
                {mode === "prompt"
                  ? "Aprila dalla schermata Home a schermo intero e ricevi le notifiche dei progetti."
                  : "Aggiungila alla schermata Home: su iPhone serve anche per ricevere le notifiche."}
              </p>
            </div>
          </div>
          <div className="mt-3 flex justify-end gap-2">
            <Button variant="ghost" className="min-h-11 md:min-h-9" onClick={dismiss}>
              Non ora
            </Button>
            {mode === "prompt" ? (
              <Button className="min-h-11 md:min-h-9" onClick={install}>
                Installa app
              </Button>
            ) : (
              <Button className="min-h-11 md:min-h-9" onClick={() => setSheetOpen(true)}>
                Come installare
              </Button>
            )}
          </div>
        </section>
      )}
      <Sheet open={sheetOpen} onOpenChange={setSheetOpen}>
        <SheetContent side="bottom" showCloseButton={false} className="mx-auto max-w-lg rounded-t-2xl pb-[env(safe-area-inset-bottom)]">
          <SheetHeader>
            <SheetTitle className="text-base font-semibold">Installa inKarma su iPhone</SheetTitle>
            <SheetDescription>
              Su iPhone e iPad le notifiche arrivano solo all&apos;app aggiunta alla schermata Home (iOS 16.4 o
              successivo). Bastano tre passaggi in Safari:
            </SheetDescription>
          </SheetHeader>
          <ol className="grid gap-3 px-4 text-sm">
            <li className="flex items-center gap-3">
              <Step n={1} />
              <span>
                Tocca <Share className="inline size-4 align-text-bottom" aria-hidden /> <strong>Condividi</strong> nella barra
                di Safari.
              </span>
            </li>
            <li className="flex items-center gap-3">
              <Step n={2} />
              <span>
                Scorri e scegli <SquarePlus className="inline size-4 align-text-bottom" aria-hidden />{" "}
                <strong>Aggiungi a Home</strong>, poi tocca <strong>Aggiungi</strong>.
              </span>
            </li>
            <li className="flex items-center gap-3">
              <Step n={3} />
              <span>
                Apri inKarma dall&apos;icona nella schermata Home e attiva le notifiche da <strong>Profilo</strong>.
              </span>
            </li>
          </ol>
          <SheetFooter>
            <Button
              className="min-h-11"
              onClick={() => {
                setSheetOpen(false);
                dismiss();
              }}
            >
              Ho capito
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>
    </>
  );
}

function Step({ n }: { n: number }) {
  return (
    <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-semibold" aria-hidden>
      {n}
    </span>
  );
}
