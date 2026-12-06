"use client";

import { BellRing } from "lucide-react";
import { useCallback, useEffect, useState, useTransition } from "react";
import { toast } from "sonner";
import { sendTestPushAction } from "@/app/(app)/profilo/actions";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { isIos, isStandalone } from "@/lib/pwa";
import { HIT_44 } from "@/lib/utils";

type State =
  | "loading"
  | "unsupported"
  | "ios-not-installed"
  | "not-configured"
  | "no-worker"
  | "denied"
  | "off"
  | "on";

const MESSAGES: Partial<Record<State, string>> = {
  unsupported: "Questo browser non supporta le notifiche push.",
  "ios-not-installed":
    "Su iPhone e iPad le notifiche arrivano solo all'app installata: in Safari tocca Condividi → Aggiungi a Home, apri inKarma dalla schermata Home e attivale da qui.",
  "not-configured": "Notifiche push non configurate sul server",
  "no-worker": "Servizio notifiche non ancora pronto: ricarica la pagina e riprova.",
  denied: "Hai bloccato le notifiche per questo sito: riattivale dalle impostazioni del browser, poi ricarica la pagina.",
};

/** VAPID public key (base64url) → bytes for pushManager.subscribe. */
function keyBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const b64 = (base64url + "=".repeat((4 - (base64url.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(b64);
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

function sameKey(a: ArrayBuffer | null | undefined, b: Uint8Array): boolean {
  if (!a) return true; // unknown (older browsers): assume it is ours
  const x = new Uint8Array(a);
  return x.length === b.length && x.every((v, i) => v === b[i]);
}

async function registration(): Promise<ServiceWorkerRegistration | undefined> {
  const timeout = new Promise<undefined>((r) => setTimeout(() => r(undefined), 5000));
  return Promise.race([navigator.serviceWorker.ready, timeout]);
}

async function saveOnServer(sub: PushSubscription, method: "POST" | "DELETE"): Promise<boolean> {
  const res = await fetch("/api/push/subscribe", {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(method === "POST" ? sub.toJSON() : { endpoint: sub.endpoint }),
  });
  return res.ok;
}

/**
 * Push on *this* device: asks the permission, subscribes with the server's VAPID public key and
 * stores the subscription (POST /api/push/subscribe); off unsubscribes and deletes it.
 * `publicKey` is null when the server has no VAPID keys.
 */
export function PushToggle({ publicKey, accountPushEnabled }: { publicKey: string | null; accountPushEnabled: boolean }) {
  const [state, setState] = useState<State>("loading");
  const [busy, setBusy] = useState(false);
  const [testing, startTest] = useTransition();

  const refresh = useCallback(async () => {
    if (isIos() && !isStandalone()) return setState("ios-not-installed");
    if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) {
      return setState("unsupported");
    }
    if (!publicKey) return setState("not-configured");
    if (Notification.permission === "denied") return setState("denied");
    const reg = await registration();
    if (!reg) return setState("no-worker");
    const sub = await reg.pushManager.getSubscription();
    if (!sub) return setState("off");
    if (!sameKey(sub.options.applicationServerKey, keyBytes(publicKey))) {
      await sub.unsubscribe().catch(() => {}); // server keys changed: the old subscription is useless
      return setState("off");
    }
    // keep the server row in sync (e.g. reassigned to whoever is signed in on this device)
    await saveOnServer(sub, "POST").catch(() => false);
    setState("on");
  }, [publicKey]);

  useEffect(() => {
    // browser-only checks after hydration
    // eslint-disable-next-line react-hooks/set-state-in-effect
    refresh().catch(() => setState("unsupported"));
  }, [refresh]);

  const enable = async () => {
    if (!publicKey) return;
    const permission = await Notification.requestPermission();
    if (permission !== "granted") {
      setState(permission === "denied" ? "denied" : "off");
      return;
    }
    const reg = await registration();
    if (!reg) return setState("no-worker");
    const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(publicKey) });
    if (!(await saveOnServer(sub, "POST"))) {
      await sub.unsubscribe().catch(() => {});
      throw new Error("save");
    }
    setState("on");
    toast.success("Notifiche attive su questo dispositivo");
  };

  const disable = async () => {
    const reg = await registration();
    const sub = await reg?.pushManager.getSubscription();
    if (sub) {
      await saveOnServer(sub, "DELETE").catch(() => false);
      await sub.unsubscribe();
    }
    setState("off");
    toast.success("Notifiche disattivate su questo dispositivo");
  };

  const toggle = async (on: boolean) => {
    setBusy(true);
    try {
      await (on ? enable() : disable());
    } catch {
      toast.error("Impossibile cambiare le notifiche su questo dispositivo. Riprova.");
      await refresh().catch(() => {});
    } finally {
      setBusy(false);
    }
  };

  const test = () =>
    startTest(async () => {
      const res = await sendTestPushAction();
      if (res.ok) toast.success("Notifica di prova inviata");
      else toast.error(res.error);
    });

  const message = MESSAGES[state];
  const switchable = state === "on" || state === "off";

  return (
    <div className="grid gap-3">
      <div className="flex items-center justify-between gap-4">
        <div className="min-w-0">
          <Label htmlFor="push-device" className="text-sm font-medium">
            Notifiche su questo dispositivo
          </Label>
          <p id="push-device-status" className="mt-0.5 text-sm text-muted-foreground" aria-live="polite">
            {state === "loading" && "Verifica in corso…"}
            {state === "on" && "Attive: questo dispositivo riceve le notifiche."}
            {state === "off" && "Disattivate su questo dispositivo."}
            {message}
          </p>
        </div>
        <Switch
          id="push-device"
          aria-describedby="push-device-status"
          checked={state === "on"}
          disabled={!switchable || busy}
          onCheckedChange={toggle}
          className={HIT_44}
        />
      </div>
      {state === "on" && !accountPushEnabled && (
        <p className="text-sm text-amber-700 dark:text-amber-400">
          «Notifiche push» è disattivato nel tuo profilo: riattivalo per ricevere le notifiche del team.
        </p>
      )}
      {state === "on" && (
        <div>
          <Button variant="outline" className="min-h-11 md:min-h-9" onClick={test} disabled={testing}>
            <BellRing aria-hidden />
            Invia notifica di prova
          </Button>
        </div>
      )}
    </div>
  );
}
