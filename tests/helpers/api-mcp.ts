import { randomUUID } from "node:crypto";
import type { ApiOperation } from "@/server/api/registry/types";
import { handleMcp } from "@/server/api/mcp";
import { API_NOW, type ApiFixture } from "./api";

export type McpCallOptions = {
  method?: string;
  /** Plaintext key (default: the fixture's key). `null` sends no Authorization header. */
  key?: string | null;
  /** Query string of the URL (e.g. `?api_key=x`). */
  search?: string;
  headers?: Record<string, string>;
  /** Raw body instead of the JSON-RPC message. */
  rawBody?: string;
  contentType?: string;
  /** Serve this operation list instead of the registry. */
  registry?: readonly ApiOperation[];
};

export type McpResult = {
  status: number;
  headers: Headers;
  /** Parsed JSON body (null when not JSON or empty). */
  body: any; // eslint-disable-line @typescript-eslint/no-explicit-any
};

/** Sends one JSON-RPC message to `handleMcp` as an MCP client would (stateless Streamable HTTP). */
export async function mcp(api: ApiFixture, message: unknown, o: McpCallOptions = {}): Promise<McpResult> {
  const headers: Record<string, string> = {
    accept: "application/json, text/event-stream",
    "content-type": o.contentType ?? "application/json",
    "x-real-ip": "9.9.9.9",
  };
  const token = o.key === undefined ? api.key.plaintext : o.key;
  if (token !== null) headers.authorization = `Bearer ${token}`;
  Object.assign(headers, o.headers);
  const method = o.method ?? "POST";
  const body = method === "POST" ? (o.rawBody ?? JSON.stringify(message)) : undefined;
  const res = await handleMcp(new Request(`https://crm.test/api/mcp${o.search ?? ""}`, { method, headers, body }), {
    db: api.db,
    deps: api.deps,
    now: API_NOW,
    registry: o.registry,
    revalidate: () => {},
  });
  const text = await res.text();
  let json: unknown = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { status: res.status, headers: res.headers, body: json };
}

let nextId = 1;
export const rpc = (method: string, params?: unknown) => ({ jsonrpc: "2.0", id: nextId++, method, ...(params === undefined ? {} : { params }) });
export const initialize = () =>
  rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } });
export const callTool = (name: string, args: Record<string, unknown> = {}) => rpc("tools/call", { name, arguments: args });
export const idemKey = () => randomUUID();
