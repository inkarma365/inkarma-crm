import { Readable } from "node:stream";
import { contentDisposition, DOWNLOAD_HEADERS } from "@/server/files/http";
import { openMessageSource } from "@/server/mail/attachments";
import { withMailUser } from "../../http";

/** The raw message as a download, at most 50 MB. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return withMailUser(async (db, user) => {
    const source = await openMessageSource(db, user, id);
    return new Response(Readable.toWeb(source.stream) as ReadableStream<Uint8Array>, {
      headers: {
        ...DOWNLOAD_HEADERS,
        "Content-Type": source.mime,
        "Content-Disposition": contentDisposition(source.filename),
      },
    });
  });
}
