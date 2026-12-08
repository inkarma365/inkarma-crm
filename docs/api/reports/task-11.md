# Task 11: MCP server `/api/mcp`

Status: DONE (one concern, see the end).

## Dependency decision

- `node_modules/@modelcontextprotocol/{core,server}` 2.4.0 was a transitive dependency of `shadcn` (`@modelcontextprotocol/server ^2.3.1`). `@modelcontextprotocol/sdk` (v1 line, latest 1.32.2) is the old package; the current stable server SDK is the v2 package `@modelcontextprotocol/server`, latest 2.5.0.
- Chosen: official SDK, `npm install --save-exact @modelcontextprotocol/server@2.5.0` (package.json pins `"2.5.0"`; satisfies shadcn's range, so one copy). The DESIGN text names `@modelcontextprotocol/sdk`; v2 is its successor.
- The SDK runs statelessly in a Next route handler (Web `Request`/`Response`): `WebStandardStreamableHTTPServerTransport` with `sessionIdGenerator: undefined`, `enableJsonResponse: true`, a fresh low-level `Server` plus transport per request. No hand-written JSON-RPC.
- Not used: `createMcpHandler`. Its legacy stateless leg answers SSE (`text/event-stream`), and `responseMode: "json"` applies only to the 2026-07-28 era. The transport with `enableJsonResponse` gives plain JSON for the 2025 protocol.
- The low-level `Server` (not `McpServer`) is used so the SDK does not validate arguments itself: the input goes through the REST pipeline's Zod validation and gets the same 422 `fields`.

## Interfaces (`src/server/api/mcp.ts`)

- `handleMcp(req: Request, opts?: HandleOpts): Promise<Response>`: route entry. Non-POST: 405 + `Allow: POST` (before auth, like OPTIONS on REST). Then kill switch 503, `authenticate` (401/400/429), Content-Type `application/json` else 415, body at most 1 MiB (413), invalid JSON: HTTP 400 JSON-RPC `-32700`. Security headers (`Cache-Control: no-store`, `X-Request-Id`, `nosniff`) set on every answer, no CORS.
- `isBinaryOperation(op)`: `bodyKind` other than json, or `responseKind === "stream"`. Derived from the registry.
- `toolName(op)`, `visibleTools(principal, ops?)`, `UNTRUSTED_WARNING`.
- `src/app/api/mcp/route.ts`: `POST, GET, DELETE, PUT, PATCH, OPTIONS` all call `handleMcp`.
- `src/server/api/pipeline.ts`: exported `baseHeaders` and `errorOutcome`; new `PipelineOpts.auditMethod` (replaces the method in the audit row). MCP calls write `method = "MCP"` plus the real `operationId`. No schema change.
- Test helper `tests/helpers/api-mcp.ts`: `mcp(api, message, opts)`, `rpc`, `initialize`, `callTool`, `idemKey`.

## Behaviour

- Tool input schema: params, query and body Zod schemas converted with `z.toJSONSchema` and flattened into one strict object; `idempotencyKey` (required, pattern) on mutations, `ifMatch` (required) where `op.ifMatch`. A name that repeats across params/query/body, or a reserved name, throws at build time (the list test builds every tool, so a registry change that collides fails CI).
- Arguments are split back into params/query/body by key; numbers and booleans in params/query become strings (the schemas already coerce). An unknown argument goes to the body (or query if no body) and the strict schema answers 422.
- Scopes in the listing: static all-of and `anyOf` as is; function scopes (customers.create/update, tasks.list, jobs transition) use the baseline `op.scopes({params:{},query:{},body:{}})` (no optional fields). The call re-checks with the real input (403 as a tool error if more is needed).
- `tools/call`: unknown tool and tool outside the key's scopes both throw the same JSON-RPC error `-32602 "Unknown tool: <name>"`; both take one `read` rate unit. `tools/list` also takes one `read` unit.
- Result: `structuredContent` = the DTO; `content` = JSON text; if the serialized result contains `"untrusted"` a first text block carries the fixed warning. Failure: `isError: true`, `structuredContent = { error, requestId, status, retryAfterS? }`. Replay adds `replayed: true`.
- Every tool description and the server `instructions` contain `UNTRUSTED_WARNING`. Annotations: `readOnlyHint`, `destructiveHint` (DELETE).

## Tests (`tests/unit/api-mcp.test.ts`, 17)

initialize; notifications/initialized + ping; tools/list filtered with schemas; full-scope key sees exactly the non-binary ops, `anyOf` ops shown with any one scope; binary ops absent (all three kinds asserted present in the registry) and calling them is Unknown tool; read call + audit row `MCP`; detail read and 404; mutation without idempotencyKey: 428 tool error, nothing written; mutation + replay + key reuse 422; validation 422, unknown argument 422, missing/stale If-Match 428/412; unknown vs out-of-scope tool identical; untrusted warning block (fake op); 401 (no key / wrong key same body), key in query 400, cookie ignored; kill switch (setting and `API_DISABLED=1`); GET/DELETE/OPTIONS 405; parse error and 415; rate limit 429 as tool error.

TDD note: tests were written against the design and failures drove two fixes (SDK legacy leg answered SSE; function-scoped ops without a baseline were hidden).

Final: `npx tsc --noEmit` clean, eslint clean on touched files, `npx vitest run`: 176 files passed, 1 skipped; 3999 tests passed, 4 skipped.

## Files

`package.json`, `package-lock.json`, `src/server/api/mcp.ts`, `src/app/api/mcp/route.ts`, `src/server/api/pipeline.ts`, `tests/unit/api-mcp.test.ts`, `tests/helpers/api-mcp.ts`, `CHANGELOG.md`. Docs left to Task 12.

## Self-review and concerns

- RateLimit headers are not forwarded on the HTTP response (one HTTP message may hold several calls); a 429 carries `retryAfterS` in the tool result instead.
- `initialize` and `ping` take no rate unit and write no audit row; only `tools/list` (rate), `tools/call` (full pipeline + audit).
- Concern: not verified under `next build` (ESM-only SDK import in a route). Vitest and tsc pass. If the Next bundler complains, add `@modelcontextprotocol/server` to `serverExternalPackages`.
- The DESIGN §11 text names `@modelcontextprotocol/sdk`; Task 12 should name `@modelcontextprotocol/server`.
