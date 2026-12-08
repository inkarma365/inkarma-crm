import apiMessages from "@/i18n/messages/server-api";
import { tFor } from "@/i18n/translate";
import type { Locale } from "@/i18n/locales";
/**
 * Google Places API (New) behind the CRM's own routes (`/api/places/*`): the key
 * (`GOOGLE_PLACES_API_KEY`) never reaches the browser. Without a key there is no client and the
 * address stays manual. `PLACES_TRANSPORT=fake`: canned answers, no network (tests and e2e).
 * The typed text and the key are never logged.
 */
import type { AddressParts } from "@/domain/address";
import { placeToAddress, type PlaceComponent } from "@/domain/places-mapping";

export type PlaceSuggestion = { id: string; mainText: string; secondaryText: string };

export type PlacesClient = {
  autocomplete(q: { input: string; sessionToken: string }): Promise<PlaceSuggestion[]>;
  /** Closes the billing session of `sessionToken`. */
  details(q: { placeId: string; sessionToken: string }): Promise<AddressParts>;
};

export type Fetch = (url: string, init: RequestInit) => Promise<Response>;

const BASE = "https://places.googleapis.com/v1";
export const AUTOCOMPLETE_FIELD_MASK = "suggestions.placePrediction.placeId,suggestions.placePrediction.text.text,suggestions.placePrediction.structuredFormat";
/** Essentials fields only: asking for more would raise the price, asking for the id alone would not close the session. */
export const DETAILS_FIELD_MASK = "addressComponents,formattedAddress";
const TIMEOUT_MS = 5000;

type Prediction = { placeId?: string; text?: { text?: string }; structuredFormat?: { mainText?: { text?: string }; secondaryText?: { text?: string } } };

export function createPlacesClient(apiKey: string, fetchImpl: Fetch = fetch, now: () => Date = () => new Date()): PlacesClient {
  async function call(url: string, fieldMask: string, init: RequestInit): Promise<unknown> {
    const res = await fetchImpl(url, {
      ...init,
      headers: { "Content-Type": "application/json", "X-Goog-Api-Key": apiKey, "X-Goog-FieldMask": fieldMask },
      cache: "no-store",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`Google Places HTTP ${res.status}`);
    return res.json();
  }
  return {
    async autocomplete({ input, sessionToken }) {
      const data = (await call(`${BASE}/places:autocomplete`, AUTOCOMPLETE_FIELD_MASK, {
        method: "POST",
        body: JSON.stringify({ input, sessionToken, languageCode: "it", regionCode: "it", includedRegionCodes: ["it"] }),
      })) as { suggestions?: { placePrediction?: Prediction }[] };
      return (data.suggestions ?? []).flatMap(({ placePrediction: p }) => {
        const mainText = p?.structuredFormat?.mainText?.text ?? p?.text?.text;
        return p?.placeId && mainText ? [{ id: p.placeId, mainText, secondaryText: p.structuredFormat?.secondaryText?.text ?? "" }] : [];
      });
    },
    async details({ placeId, sessionToken }) {
      const query = new URLSearchParams({ sessionToken, languageCode: "it", regionCode: "IT" });
      const data = (await call(`${BASE}/places/${encodeURIComponent(placeId)}?${query}`, DETAILS_FIELD_MASK, { method: "GET" })) as {
        addressComponents?: PlaceComponent[];
      };
      if (!data.addressComponents?.length) throw new Error("Google Places: risposta senza indirizzo");
      return placeToAddress(data.addressComponents, placeId, now().getTime());
    },
  };
}

const part = (type: string, longText: string, shortText = longText): PlaceComponent => ({ types: [type], longText, shortText });
const ferrara = [part("administrative_area_level_3", "Ferrara"), part("administrative_area_level_2", "Ferrara", "FE"), part("country", "Italia", "IT")];

const FAKE_PLACES: { id: string; mainText: string; secondaryText: string; components: PlaceComponent[] }[] = [
  {
    id: "fake-giovecca-47",
    mainText: "Corso della Giovecca, 47",
    secondaryText: "44121 Ferrara FE",
    components: [part("route", "Corso della Giovecca"), part("street_number", "47"), part("postal_code", "44121"), ...ferrara],
  },
  {
    id: "fake-via-bologna",
    mainText: "Via Bologna",
    secondaryText: "Ferrara FE",
    components: [part("route", "Via Bologna"), part("postal_code", "44124"), ...ferrara],
  },
];

/** No network: every word typed must appear in a canned address. */
export function createFakePlacesClient(now: () => Date = () => new Date()): PlacesClient {
  return {
    async autocomplete({ input }) {
      const words = input.toLowerCase().split(/\s+/).filter(Boolean);
      return FAKE_PLACES.filter((p) => words.every((w) => `${p.mainText} ${p.secondaryText}`.toLowerCase().includes(w))).map(
        ({ id, mainText, secondaryText }) => ({ id, mainText, secondaryText }),
      );
    },
    async details({ placeId }) {
      const p = FAKE_PLACES.find((x) => x.id === placeId);
      if (!p) throw new Error("fake Places: id sconosciuto");
      return placeToAddress(p.components, placeId, now().getTime());
    },
  };
}

type Env = Record<string, string | undefined>;

/** The client for the environment, or null: suggestions off, manual entry only. */
export function placesClient(env: Env = process.env): PlacesClient | null {
  if (env.PLACES_TRANSPORT === "fake") return createFakePlacesClient();
  const key = env.GOOGLE_PLACES_API_KEY?.trim();
  return key ? createPlacesClient(key) : null;
}

export const placesEnabled = (env: Env = process.env) => env.PLACES_TRANSPORT === "fake" || !!env.GOOGLE_PLACES_API_KEY?.trim();

// ---------------------------------------------------------------------------------------------
// Requests of the routes
// ---------------------------------------------------------------------------------------------

export const INPUT_MIN = 3;
export const INPUT_MAX = 120;
export const RATE_LIMIT = { max: 30, windowMs: 10_000 };
export const PLACES_UNAVAILABLE = "Ricerca indirizzi non disponibile. Inseriscilo a mano.";
export const PLACES_TOO_MANY = "Troppe ricerche ravvicinate. Attendi qualche secondo.";

/** In memory, per user (single Node process): stops a looping client from spending the quota. */
export function createRateLimiter(max = RATE_LIMIT.max, windowMs = RATE_LIMIT.windowMs) {
  const hits = new Map<string, number[]>();
  return (key: string, now: number): boolean => {
    const recent = (hits.get(key) ?? []).filter((t) => now - t < windowMs);
    const ok = recent.length < max;
    if (ok) recent.push(now);
    hits.set(key, recent);
    return ok;
  };
}

const LIMITER = Symbol.for("inkarma.placesLimiter");
export function placesLimiter() {
  const g = globalThis as { [LIMITER]?: ReturnType<typeof createRateLimiter> };
  return (g[LIMITER] ??= createRateLimiter());
}

export type PlacesReply = { status: number; body: unknown };
type RequestCtx = { userId: string; client: PlacesClient | null; allow: ReturnType<typeof createRateLimiter>; now: number; locale?: Locale };

const SESSION = /^[A-Za-z0-9_-]{8,64}$/;
const PLACE_ID = /^[A-Za-z0-9_-]{1,300}$/;
const bad = (locale: Locale = "it"): PlacesReply => ({ status: 400, body: { error: tFor(apiMessages, locale)("invalidRequest") } });

async function reply(ctx: RequestCtx, run: (client: PlacesClient) => Promise<unknown>): Promise<PlacesReply> {
  if (!ctx.client) return { status: 503, body: { disabled: true } };
  if (!ctx.allow(ctx.userId, ctx.now)) return { status: 429, body: { error: tFor(apiMessages, ctx.locale ?? "it")("placesRate") } };
  try {
    return { status: 200, body: await run(ctx.client) };
  } catch (e) {
    console.error("[places]", e instanceof Error ? e.message : e);
    return { status: 502, body: { error: tFor(apiMessages, ctx.locale ?? "it")("placesUnavailable") } };
  }
}

/** `?q=<text>&s=<session token>` → `{ suggestions }`. */
export function autocompleteRequest(params: URLSearchParams, ctx: RequestCtx): Promise<PlacesReply> {
  const input = params.get("q")?.trim() ?? "";
  const sessionToken = params.get("s") ?? "";
  if (input.length < INPUT_MIN || input.length > INPUT_MAX || !SESSION.test(sessionToken)) return Promise.resolve(bad(ctx.locale));
  return reply(ctx, async (c) => ({ suggestions: await c.autocomplete({ input, sessionToken }) }));
}

/** `?id=<place id>&s=<session token>` → `{ address }`. */
export function detailsRequest(params: URLSearchParams, ctx: RequestCtx): Promise<PlacesReply> {
  const placeId = params.get("id") ?? "";
  const sessionToken = params.get("s") ?? "";
  if (!PLACE_ID.test(placeId) || !SESSION.test(sessionToken)) return Promise.resolve(bad(ctx.locale));
  return reply(ctx, async (c) => ({ address: await c.details({ placeId, sessionToken }) }));
}
