"use server";

import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { getDb } from "@/db/client";
import { clientIp } from "@/lib/client-ip";
import { userMessage } from "@/server/errors";
import { isPublicToken } from "@/server/public-job";
import {
  clearPasswordFailures,
  PASSWORD_ATTEMPTS_PER_HOUR,
  PASSWORD_MAX,
  passwordAttemptsLeft,
  recordPasswordFailure,
  signUnlockCookie,
  UNLOCK_TTL_MS,
  unlockCookieName,
  verifySharePassword,
} from "@/server/files/shares-access";
import { resolveShareToken } from "@/server/files/shares";

export type UnlockState = { kind: "idle" } | { kind: "error"; error: string };

/**
 * Public action: NO session. The link token and the password are the only authorisation. Password
 * attempts (counted before checking, cleared on success) are limited to 10 per hour for each share
 * and IP (memory only). On success an HttpOnly cookie signed for this share only (12 h) is set and the page reloads unlocked.
 * FormData: token, password.
 */
export async function unlockShareAction(_prev: UnlockState, form: FormData): Promise<UnlockState> {
  const field = (k: string) => {
    const v = form.get(k);
    return typeof v === "string" ? v : "";
  };
  const token = field("token");
  const password = field("password");
  if (!isPublicToken(token)) return { kind: "error", error: "Richiesta non valida: ricarica la pagina e riprova" };
  if (!password) return { kind: "error", error: "Scrivi la password" };

  const now = new Date();
  let shareId: string;
  try {
    const r = resolveShareToken(getDb(), token, now);
    if (!r.ok) return { kind: "error", error: "Questo link non è più disponibile" };
    if (!r.share.passwordHash) {
      shareId = "";
    } else {
      shareId = r.share.id;
      const ip = clientIp(await headers());
      if (!passwordAttemptsLeft(shareId, ip, now)) {
        return { kind: "error", error: `Troppi tentativi sbagliati (massimo ${PASSWORD_ATTEMPTS_PER_HOUR} all'ora): riprova più tardi` };
      }
      // Count the attempt BEFORE the (slow, async) scrypt check, so parallel requests cannot all
      // pass the limit above while their verifications are still running; a success clears it.
      recordPasswordFailure(shareId, ip, now);
      if (password.length > PASSWORD_MAX || !(await verifySharePassword(password, r.share.passwordHash))) {
        return { kind: "error", error: "Password non corretta" };
      }
      clearPasswordFailures(shareId, ip);
    }
  } catch (e) {
    return { kind: "error", error: userMessage(e, "unlockShare") };
  }
  if (!shareId) redirect(`/t/${token}`); // no password on this link: nothing to unlock
  (await cookies()).set(unlockCookieName(shareId), signUnlockCookie(shareId, now), {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: Math.floor(UNLOCK_TTL_MS / 1000),
  });
  redirect(`/t/${token}`);
}
