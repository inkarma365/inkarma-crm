"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { sha256 } from "@/lib/sha256";
import { solvePow } from "./pow-solver";

/** A challenge as the server hands it out. */
export type PowChallenge = { challenge: string; salt: string; bits: number; iat: number; exp: number };
export type PowRefresh = () => Promise<({ ok: true } & PowChallenge) | { ok: false; error: string }>;

/** The server refuses a solution less than 3 s after the challenge was issued: wait a bit more than that. */
const MIN_WAIT_MS = 3500;
/** A challenge lives 2 hours; ask for a new one 10 minutes before. */
const REFRESH_BEFORE_MS = 10 * 60_000;

/**
 * Solves the antispam challenge as soon as the page is hydrated. `ready` turns true when the nonce is
 * found AND the minimum wait has passed. `refresh()` fetches a new challenge (after an error, or by
 * itself shortly before the old one expires).
 */
export function usePow(initial: PowChallenge, refreshAction: PowRefresh) {
  const [ch, setCh] = useState<PowChallenge>(initial);
  const [nonce, setNonce] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const action = useRef(refreshAction);
  useEffect(() => {
    action.current = refreshAction;
  });

  const refresh = useCallback(async () => {
    setNonce(null);
    setReady(false);
    const r = await action.current();
    if (r.ok) {
      setFailed(false);
      setCh({ challenge: r.challenge, salt: r.salt, bits: r.bits, iat: r.iat, exp: r.exp });
    } else {
      setFailed(true);
    }
  }, []);

  useEffect(() => {
    const ctl = new AbortController();
    let wait: ReturnType<typeof setTimeout> | undefined;
    const started = Date.now();
    solvePow({ salt: ch.salt, bits: ch.bits, sha256, signal: ctl.signal }).then((n) => {
      if (n === null || ctl.signal.aborted) return;
      setNonce(n);
      wait = setTimeout(() => setReady(true), Math.max(0, started + MIN_WAIT_MS - Date.now()));
    });
    const renew = setTimeout(() => void refresh(), Math.max(60_000, ch.exp - ch.iat - REFRESH_BEFORE_MS));
    return () => {
      ctl.abort();
      clearTimeout(wait);
      clearTimeout(renew);
    };
  }, [ch, refresh]);

  return { challenge: ch.challenge, nonce: nonce ?? "", ready: ready && nonce !== null, failed, refresh };
}
