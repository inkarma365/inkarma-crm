import type { ApiOperation, HttpMethod } from "./registry/types";

type Segment = { literal: string } | { param: string };

type Route = { op: ApiOperation; segments: Segment[] };

export type RouteMatch =
  | { kind: "match"; op: ApiOperation; params: Record<string, string> }
  | { kind: "not_found" }
  | { kind: "method_not_allowed"; allow: HttpMethod[] };

export type Router = { match(method: string, segments: readonly string[]): RouteMatch };

function parseTemplate(path: string): Segment[] {
  return path
    .split("/")
    .slice(1)
    .map((s) => {
      const m = /^\{(\w+)\}$/.exec(s);
      return m ? { param: m[1] } : { literal: s };
    });
}

function matchSegments(route: Route, parts: readonly string[]): Record<string, string> | null {
  if (route.segments.length !== parts.length) return null;
  const params: Record<string, string> = {};
  for (let i = 0; i < parts.length; i++) {
    const seg = route.segments[i];
    if ("literal" in seg) {
      if (seg.literal !== parts[i]) return null;
    } else {
      if (parts[i] === "") return null;
      try {
        params[seg.param] = decodeURIComponent(parts[i]);
      } catch {
        return null;
      }
    }
  }
  return params;
}

/** Literal segments before parameters: the first position where one route is literal and the other a parameter decides. */
function moreSpecific(a: Route, b: Route): number {
  for (let i = 0; i < a.segments.length; i++) {
    const la = "literal" in a.segments[i];
    const lb = "literal" in b.segments[i];
    if (la !== lb) return la ? -1 : 1;
  }
  return 0;
}

/** Builds a router over a list of operations. Two operations with the same method and template are a programming error. */
export function createRouter(ops: readonly ApiOperation[]): Router {
  const routes: Route[] = ops.map((op) => ({ op, segments: parseTemplate(op.path) }));
  const seen = new Set<string>();
  for (const op of ops) {
    const key = `${op.method} ${op.path.replace(/\{\w+\}/g, "{}")}`;
    if (seen.has(key)) throw new Error(`API operation registered twice: ${key}`);
    seen.add(key);
  }
  return {
    match(method, parts) {
      const hits: { route: Route; params: Record<string, string> }[] = [];
      const allow = new Set<HttpMethod>();
      for (const route of routes) {
        const params = matchSegments(route, parts);
        if (!params) continue;
        allow.add(route.op.method);
        if (route.op.method === method) hits.push({ route, params });
      }
      if (hits.length > 0) {
        hits.sort((x, y) => moreSpecific(x.route, y.route));
        return { kind: "match", op: hits[0].route.op, params: hits[0].params };
      }
      if (allow.size > 0) return { kind: "method_not_allowed", allow: [...allow].sort() };
      return { kind: "not_found" };
    },
  };
}
