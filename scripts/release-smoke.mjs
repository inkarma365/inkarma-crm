// Smoke test of a running release (node release/server.js): used by the CI "release" job and by
// the local check in docs/deploy.md. Not shipped to the server.
//   SMOKE_URL=http://127.0.0.1:3000 SMOKE_ORIGIN=https://crm.example.it \
//   SMOKE_EMAIL=... SMOKE_PASSWORD=... node scripts/release-smoke.mjs
// SMOKE_ORIGIN is the public origin (BETTER_AUTH_URL): Better Auth and the PDF route check Origin.
// Without SMOKE_EMAIL only the unauthenticated checks run. Prints one line per check; exit 1 on failure.
const base = (process.env.SMOKE_URL || "http://127.0.0.1:3000").replace(/\/+$/, "");
const origin = process.env.SMOKE_ORIGIN || base;
const email = process.env.SMOKE_EMAIL;
const password = process.env.SMOKE_PASSWORD;

let failed = 0;
async function check(name, fn) {
  try {
    const detail = await fn();
    console.log(`ok   ${name}${detail ? ` (${detail})` : ""}`);
  } catch (err) {
    failed++;
    console.log(`FAIL ${name}: ${err instanceof Error ? err.message : err}`);
  }
}
function expect(cond, msg) {
  if (!cond) throw new Error(msg);
}
const get = (path, headers = {}) => fetch(base + path, { headers, redirect: "manual" });

await check("GET /api/healthz → {\"ok\":true}", async () => {
  const res = await get("/api/healthz");
  const body = await res.text();
  expect(res.status === 200 && body === '{"ok":true}', `HTTP ${res.status} ${body.slice(0, 200)}`);
  return body;
});

await check("GET /login (pagina di accesso)", async () => {
  const res = await get("/login");
  const html = await res.text();
  expect(res.status === 200 && html.includes("<html"), `HTTP ${res.status}`);
});

await check("GET / senza sessione → redirect a /login", async () => {
  const res = await get("/");
  expect(res.status >= 300 && res.status < 400 && (res.headers.get("location") ?? "").includes("/login"), `HTTP ${res.status} ${res.headers.get("location")}`);
});

await check("static: /manifest.webmanifest, /serwist/sw.js, /icons/192.png, /_next/static", async () => {
  for (const p of ["/manifest.webmanifest", "/serwist/sw.js", "/icons/192.png"]) {
    const res = await get(p);
    expect(res.status === 200, `${p} → HTTP ${res.status}`);
  }
  const html = await (await get("/login")).text();
  const chunk = /\/_next\/static\/[^"']+\.js/.exec(html)?.[0];
  expect(chunk, "nessun chunk /_next/static nella pagina di login");
  const res = await get(chunk);
  expect(res.status === 200, `${chunk} → HTTP ${res.status}`);
});

if (email && password) {
  let cookie = "";
  await check("login (Better Auth, email e password)", async () => {
    const res = await fetch(`${base}/api/auth/sign-in/email`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: origin },
      body: JSON.stringify({ email, password }),
    });
    expect(res.status === 200, `HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
    cookie = res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
    expect(cookie.includes("session_token"), "nessun cookie di sessione");
    return cookie.split("=")[0];
  });

  await check("sessione valida e pagina Oggi", async () => {
    const res = await get("/api/auth/get-session", { Cookie: cookie });
    const s = await res.json();
    expect(s?.user?.email === email.toLowerCase(), `sessione: ${JSON.stringify(s).slice(0, 200)}`);
    const home = await get("/", { Cookie: cookie });
    expect(home.status === 200, `/ → HTTP ${home.status}`);
    return s.user.role;
  });

  await check("PDF (anteprima condizioni: react-pdf, fontkit, font Inter)", async () => {
    const form = new FormData();
    form.set("workspace", "web");
    form.set("text", "Condizioni di prova: àèìòù €.");
    const res = await fetch(`${base}/impostazioni/condizioni/anteprima`, {
      method: "POST",
      headers: { Cookie: cookie, Origin: origin },
      body: form,
    });
    const buf = Buffer.from(await res.arrayBuffer());
    expect(res.status === 200, `HTTP ${res.status} ${buf.toString("utf8", 0, 200)}`);
    expect(buf.subarray(0, 5).toString() === "%PDF-", `non è un PDF: ${res.headers.get("content-type")}`);
    return `${buf.length} byte`;
  });
}

if (failed) {
  console.log(`${failed} controlli falliti`);
  process.exit(1);
}
console.log("smoke ok");
