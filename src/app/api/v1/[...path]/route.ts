import { handleHttp } from "@/server/api/pipeline";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// One catch-all: the registry decides what exists (docs/api/DESIGN.md §5). OPTIONS answers 405, no CORS.
const handle = (req: Request) => handleHttp(req);

export const GET = handle;
export const POST = handle;
export const PATCH = handle;
export const PUT = handle;
export const DELETE = handle;
export const OPTIONS = handle;
