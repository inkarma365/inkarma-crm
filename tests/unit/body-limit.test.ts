import { describe, expect, it } from "vitest";
import { readLimitedFormData } from "@/server/body-limit";

const URL_ = "http://localhost/impostazioni/condizioni/anteprima";

function streamed(chunks: string[]): Request {
  const enc = new TextEncoder();
  let pulled = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(c) {
      if (pulled < chunks.length) c.enqueue(enc.encode(chunks[pulled++]));
      else c.close();
    },
  });
  // no Content-Length: a chunked upload
  return new Request(URL_, {
    method: "POST",
    body,
    headers: { "content-type": "application/x-www-form-urlencoded" },
    duplex: "half",
  } as RequestInit);
}

describe("readLimitedFormData", () => {
  it("parses a multipart form under the limit", async () => {
    const fd = new FormData();
    fd.set("workspace", "web");
    fd.set("text", "Perché è così\r\nseconda riga");
    const r = await readLimitedFormData(new Request(URL_, { method: "POST", body: fd }), 64 * 1024);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.data.get("text")).toBe("Perché è così\r\nseconda riga");
  });

  it("parses an urlencoded form under the limit", async () => {
    const r = await readLimitedFormData(
      new Request(URL_, {
        method: "POST",
        body: new URLSearchParams({ workspace: "mkt", text: "ciao" }),
      }),
      1024,
    );
    expect(r.ok && r.data.get("workspace")).toBe("mkt");
  });

  it("refuses a declared Content-Length over the limit without reading the body", async () => {
    const req = new Request(URL_, {
      method: "POST",
      body: "text=" + "a".repeat(2000),
      headers: { "content-type": "application/x-www-form-urlencoded" },
    });
    const declared = new Request(req, {
      headers: { ...Object.fromEntries(req.headers), "content-length": "2005" },
    });
    const r = await readLimitedFormData(declared, 1024);
    expect(r).toEqual({ ok: false, status: 413 });
    expect(declared.bodyUsed).toBe(false);
  });

  it("stops reading a chunked body as soon as it passes the limit", async () => {
    const chunks = Array.from({ length: 100 }, () => "a".repeat(512)); // 50 KB in total
    const r = await readLimitedFormData(streamed(["text=", ...chunks]), 4 * 1024);
    expect(r).toEqual({ ok: false, status: 413 });
  });

  it("accepts a chunked body under the limit", async () => {
    const r = await readLimitedFormData(streamed(["workspace=rd&", "text=", "ciao"]), 1024);
    expect(r.ok && r.data.get("text")).toBe("ciao");
  });

  it("answers 400 to a body that is not a form", async () => {
    const r = await readLimitedFormData(
      new Request(URL_, {
        method: "POST",
        body: "{}",
        headers: { "content-type": "application/json" },
      }),
      1024,
    );
    expect(r).toEqual({ ok: false, status: 400 });
  });
});
