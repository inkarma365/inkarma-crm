import { describe, expect, it } from "vitest";
import { plainTextDocument, sanitizeEmailHtml } from "@/server/mail/sanitize";

const cidUrl = (cid: string) => (cid === "logo@x" ? "/api/posta/allegati/m1/2?inline=1" : null);
const clean = (html: string, allowRemoteImages = false) => sanitizeEmailHtml(html, { allowRemoteImages, cidUrl });
/** What comes from the email: the document without our own head. */
const body = (html: string, images = false) => clean(html, images).html.split(/<body[^>]*>/)[1].replace("</body></html>", "");
const everything = (html: string, images = false) => clean(html, images).html.replace(/<meta [^>]*>/g, "").toLowerCase();

const VECTORS: [string, string][] = [
  ["script", "<script>alert(1)</script>"],
  ["script with attributes", '<SCRIPT SRC="https://evil.example/x.js"></SCRIPT>'],
  ["unclosed script", "<script>alert(1)"],
  ["split script", "<scr<script></script>ipt>alert(1)</script>"],
  ["img onerror", '<img src=x onerror="alert(1)">'],
  ["body onload", '<body onload="alert(1)"><p>x</p></body>'],
  ["svg onload", '<svg onload="alert(1)"><circle/></svg>'],
  ["svg script", "<svg><script>alert(1)</script></svg>"],
  ["math", '<math><mtext><img src=x onerror=alert(1)></mtext></math>'],
  ["javascript href", '<a href="javascript:alert(1)">x</a>'],
  ["javascript href mixed case and tab", '<a href=" JaVa\tScRiPt:alert(1)">x</a>'],
  ["entity-encoded scheme", '<a href="&#106;&#97;&#118;&#97;script&#58;alert(1)">x</a>'],
  ["hex-encoded scheme", '<a href="&#x6A;avascript&colon;alert(1)">x</a>'],
  ["javascript img src", '<img src="javascript:alert(1)">'],
  ["javascript srcset", '<img srcset="javascript:alert(1) 1x">'],
  ["javascript formaction", '<button formaction="javascript:alert(1)">x</button>'],
  ["vbscript", '<a href="vbscript:msgbox(1)">x</a>'],
  ["data html link", '<a href="data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==">x</a>'],
  ["data svg image", '<img src="data:image/svg+xml,<svg onload=alert(1)>">'],
  ["meta refresh", '<meta http-equiv="refresh" content="0;url=https://evil.example">'],
  ["base", '<base href="https://evil.example/"><a href="x">x</a>'],
  ["form", '<form action="https://evil.example"><input name="password" type="password"></form>'],
  ["iframe", '<iframe src="https://evil.example"></iframe>'],
  ["iframe srcdoc", '<iframe srcdoc="<script>alert(1)</script>"></iframe>'],
  ["object", '<object data="https://evil.example/x.swf"></object>'],
  ["embed", '<embed src="https://evil.example/x.swf">'],
  ["stylesheet link", '<link rel="stylesheet" href="https://evil.example/x.css">'],
  ["css expression", '<div style="width: expression(alert(1))">x</div>'],
  ["css javascript url", '<div style="background:url(javascript:alert(1))">x</div>'],
  ["css escaped url", '<div style="background:u\\72l(\\6A avascript:alert(1))">x</div>'],
  ["css import", "<style>@import url(https://evil.example/x.css);</style><p>x</p>"],
  ["css import without url", '<style>@import "https://evil.example/x.css";</style><p>x</p>'],
  ["style breakout", "<style>a{}\\3C /style\\3E \\3C script\\3E alert(1)</style><p>x</p>"],
  ["css behavior", '<div style="behavior:url(x.htc);-moz-binding:url(x.xml#y)">x</div>'],
  ["nested comments", "<!--<!-- --><script>alert(1)</script>-->"],
  ["conditional comment", "<!--[if IE]><script>alert(1)</script><![endif]-->"],
  ["attribute breakout", '<a title="x&quot; onmouseover=&quot;alert(1)">x</a>'],
  ["noscript trick", '<noscript><p title="</noscript><img src=x onerror=alert(1)>">'],
  ["textarea trick", "<textarea></textarea><script>alert(1)</script></textarea>"],
  ["template", "<template><script>alert(1)</script></template>"],
  ["xlink", '<a xlink:href="javascript:alert(1)">x</a>'],
  ["relative link into the CRM", '<a href="/impostazioni">x</a>'],
  ["relative image into the CRM", '<img src="/api/posta/messaggi">'],
];

const FORBIDDEN = [
  /<script/, /<svg/, /<iframe/, /<object/, /<embed/, /<form/, /<input/, /<button/, /<base/, /<link/, /<meta/, /<math/,
  /<[^>]*\son[a-z]+\s*=/, /(href|src|action|data)\s*=\s*"\s*(javascript|vbscript|data:text)/, /javascript:/, /vbscript:/,
  /expression\s*\(/, /@import/, /behavior:/, /-moz-binding/, /data:image\/svg/, /(href|src)="\//, /<[^>]*https:\/\/evil/,
];

describe("sanitizeEmailHtml: attacks", () => {
  it.each(VECTORS)("neutralises %s", (_name, html) => {
    const out = everything(html);
    // text that merely mentions a script (escaped inside an attribute or text) is harmless
    const markup = out.replace(/="[^"]*&quot;[^"]*"/g, '=""');
    for (const pattern of FORBIDDEN) expect(markup).not.toMatch(pattern);
    expect(out.match(/<\/style>/g)!.length).toBe(out.match(/<style>/g)!.length);
  });
});

describe("sanitizeEmailHtml: formatting and links", () => {
  it("keeps the layout of an ordinary email", () => {
    const out = body(
      '<table width="600" bgcolor="#ffffff" cellpadding="0"><tr><td style="color:red;padding:4px" align="center"><h2>Ciao</h2><font color="#333">testo</font></td></tr></table>',
    );
    expect(out).toContain('<table width="600" bgcolor="#ffffff" cellpadding="0">');
    expect(out).toMatch(/<td style="color:red;padding:4px" align="center">/);
    expect(out).toContain("<h2>Ciao</h2>");
  });

  it("keeps style blocks, without what they must not load", () => {
    const out = clean("<head><title>Titolo</title><style>.a{color:red}</style></head><body><p class='a'>x</p></body>").html;
    expect(out).toContain(".a{color:red}");
    expect(out).toContain('<p class="a">x</p>');
    expect(out).not.toContain("Titolo");
  });

  it("opens links outside, without referrer", () => {
    expect(body('<a href="https://example.com/a?b=1" target="_self">x</a>')).toBe(
      '<a href="https://example.com/a?b=1" target="_blank" rel="noopener noreferrer">x</a>',
    );
    expect(body('<a href="mailto:info@example.com">x</a>')).toContain('target="_blank"');
    expect(body('<a href="#parte">x</a>')).toBe('<a href="#parte">x</a>');
  });
});

describe("sanitizeEmailHtml: images", () => {
  const REMOTE: [string, string][] = [
    ["img src", '<img src="https://cdn.example.com/a.png" alt="foto">'],
    ["protocol-relative", '<img src="//cdn.example.com/a.png">'],
    ["srcset", '<img src="https://cdn.example.com/a.png" srcset="https://cdn.example.com/b.png 2x">'],
    ["background attribute", '<table background="https://cdn.example.com/bg.png"><tr><td>x</td></tr></table>'],
    ["inline style", "<div style=\"background-image:url('https://cdn.example.com/bg.png')\">x</div>"],
    ["style block", "<style>.a{background:url(https://cdn.example.com/bg.png)}</style><p class='a'>x</p>"],
    ["escaped style", '<div style="background:u\\rl(https://cdn.example.com/bg.png)">x</div>'],
  ];

  it.each(REMOTE)("blocks a remote image in %s", (_name, html) => {
    const result = clean(html);
    expect(result.html).not.toContain("cdn.example.com");
    expect(result.blockedImages).toBeGreaterThan(0);
    expect(result.html).toContain(`data-immagini-bloccate="${result.blockedImages}"`);
  });

  it.each(REMOTE.filter(([name]) => name !== "escaped style"))("loads it on request: %s", (_name, html) => {
    const result = clean(html, true);
    expect(result.html).toContain("https://cdn.example.com/");
    expect(result.blockedImages).toBe(0);
  });

  it("shows a placeholder, and drops tracking pixels altogether", () => {
    expect(body('<img src="https://cdn.example.com/a.png" alt="Offerta">')).toMatch(
      /<img src="data:image\/gif;base64,[^"]+" alt="Offerta" class="crm-immagine-bloccata" \/>/,
    );
    const pixel = clean('<p>x</p><img src="https://track.example.com/o.gif" width="1" height="1">');
    expect(pixel.html).not.toContain("<img");
    expect(pixel.blockedImages).toBe(0);
  });

  it("points cid: images to the attachments route and drops unknown ones", () => {
    expect(body('<img src="cid:logo@x">')).toBe('<img src="/api/posta/allegati/m1/2?inline=1" />');
    expect(body('<img src="cid:altro@x">')).toBe("<img />");
    expect(body('<div style="background:url(cid:logo@x)">x</div>')).toContain("/api/posta/allegati/m1/2?inline=1");
  });

  it("keeps small raster data images", () => {
    expect(body('<img src="data:image/png;base64,iVBORw0KGgo=">')).toContain('src="data:image/png;base64,iVBORw0KGgo="');
  });
});

describe("plainTextDocument", () => {
  it("escapes the text", () => {
    expect(plainTextDocument("<b> & </pre><script>")).toContain("<pre>&lt;b&gt; &amp; &lt;/pre&gt;&lt;script&gt;</pre>");
  });
});
