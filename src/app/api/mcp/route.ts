import { handleMcp } from "@/server/api/mcp";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// MCP over stateless Streamable HTTP: POST only, JSON answers. GET, DELETE and OPTIONS answer 405 (no SSE stream, no sessions, no CORS).
const handle = (req: Request) => handleMcp(req);

export const POST = handle;
export const GET = handle;
export const DELETE = handle;
export const PUT = handle;
export const PATCH = handle;
export const OPTIONS = handle;
