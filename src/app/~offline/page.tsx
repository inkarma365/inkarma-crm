import type { Metadata } from "next";
import { WifiOff } from "lucide-react";
import { RetryButton } from "./retry-button";

export const metadata: Metadata = { title: "Offline · inKarma CRM" };

// Precached by the service worker (src/app/serwist/[path]/route.ts) and shown for any page that
// cannot load without a connection. Static: no session, no data.
export default function OfflinePage() {
  return (
    <main className="flex min-h-dvh flex-1 items-center justify-center px-6 py-12">
      <div className="flex max-w-sm flex-col items-center text-center">
        <span className="mb-5 flex size-14 items-center justify-center rounded-2xl bg-muted text-muted-foreground">
          <WifiOff className="size-7" aria-hidden />
        </span>
        <h1 className="text-2xl font-semibold tracking-tight">Sei offline</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          inKarma ha bisogno della connessione per mostrare progetti e clienti: per riservatezza i dati
          non vengono salvati su questo dispositivo.
        </p>
        <p className="mt-2 text-sm text-muted-foreground">La pagina si ricarica da sola quando torna la rete.</p>
        <RetryButton />
      </div>
    </main>
  );
}
