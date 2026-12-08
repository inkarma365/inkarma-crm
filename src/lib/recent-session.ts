import { headers } from "next/headers";
import { auth } from "./auth";

/** Writes on API keys need a login younger than this (docs/api/DESIGN.md §3). */
export const RECENT_SESSION_MS = 15 * 60_000;

export const RECENT_LOGIN_MESSAGE = "Per modificare le chiavi API accedi di nuovo: la sessione deve avere meno di 15 minuti.";
export const IMPERSONATION_MESSAGE = "Durante l'impersonificazione non puoi gestire le chiavi API: esci e accedi con il tuo account.";

type SessionLike = { createdAt: Date | string | number; impersonatedBy?: string | null };

/** The Italian message to show when the session may not write, or null when it may. */
export function sessionWriteProblem(session: SessionLike | null | undefined, now: Date): string | null {
  if (!session) return RECENT_LOGIN_MESSAGE;
  if (session.impersonatedBy) return IMPERSONATION_MESSAGE;
  const created = new Date(session.createdAt).getTime();
  if (!Number.isFinite(created) || now.getTime() - created >= RECENT_SESSION_MS) return RECENT_LOGIN_MESSAGE;
  return null;
}

/**
 * Reads the full better-auth session (`getSessionUser` drops `impersonatedBy`) and returns the
 * reason a write is refused, or null. The caller turns it into an action result; no redirect.
 */
export async function recentSessionProblem(now: Date = new Date()): Promise<string | null> {
  const data = await auth.api.getSession({ headers: await headers() });
  return sessionWriteProblem(data?.session as SessionLike | undefined, now);
}
