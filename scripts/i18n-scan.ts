import ts from "typescript";
import { readdirSync, readFileSync, writeFileSync, statSync } from "node:fs";
import { resolve, relative, join } from "node:path";
import { pathToFileURL } from "node:url";

export const EXCLUSIONS = [
  "src/app/tickets/", // Customer ticket portal.
  "src/components/tickets/public/", // Customer ticket components.
  "src/app/api/t/", // Customer transfer API.
  "src/app/api/preventivo/", // Customer quote API.
  "src/app/health/", // Public status page.
  "src/domain/provinces.ts", // Geographic data, not UI copy.
  "src/domain/news.ts", // Frozen Italian news source, translated separately.
  "src/server/tickets/public.ts", // Customer ticket replies.
  "src/server/tickets/emails.ts", // Customer ticket email.
  "src/server/tickets/replies.ts", // Customer ticket replies.
  "src/server/tickets/antibot.ts", // Customer ticket errors.
  "src/server/email/content.ts", // Customer email content.
  "src/app/s/", // Customer project pages.
  "src/app/firma/", // Customer signatures.
  "src/app/t/", // Customer transfers.
  "src/app/preventivo/", // Customer quotes.
  "src/components/public/", // Customer components.
  "src/components/signature/", // Customer signatures.
  "src/pdf/", // Customer documents.
  "src/domain/default-templates.ts", // Customer email templates.
  "src/domain/default-conditions.ts", // Customer terms.
  "src/server/ai/prompts/", // Model instructions.
  "src/server/receipt-email.ts", // Customer email.
  "src/i18n/", // Translation catalogs.
  "src/db/", // Database internals.
  "src/server/api/ops/", // External API operation docs and protocol errors: read by agents and developers only (the audit log shows the operationId).
  "src/server/api/openapi.ts", // OpenAPI document of the external API.
  "src/server/api/mcp.ts", // MCP tool descriptions and errors, read by external agents.
  "src/server/api/dto/", // Placeholders inside external API responses.
  "src/lib/public-paths.ts", // Protocol errors of the external API (body size checks).
];
type Finding = { file: string; line: number; text: string };

const attributes = new Set([
  "title",
  "placeholder",
  "aria-label",
  "alt",
  "label",
  "description",
  "tooltip",
  "emptyText",
]);
const properties = new Set([
  "label",
  "title",
  "message",
  "error",
  "description",
  "text",
  "placeholder",
  "hint",
  "name",
  "summary",
  "heading",
]);

const OPT_OUT = /i18n:\s*(?:customer-facing|data)/;
const TRANSLATION_CALL = /^(?:t(?:\.plural)?|vmsg|ref|userError|console\.[\w]+)$/;
const SHORT_CIRCUIT = [
  ts.SyntaxKind.AmpersandAmpersandToken,
  ts.SyntaxKind.BarBarToken,
  ts.SyntaxKind.QuestionQuestionToken,
];

/** Does this string look like prose (as opposed to an identifier, a URL or a path)? */
function phrase(value: string) {
  const s = value.trim();
  return (
    /[\p{L}]/u.test(s) &&
    !/^(?:https?:|\/|[\w.-]+\/[\w.+-]+$)/.test(s) &&
    (/\p{L}{2,}\s+\S/u.test(s) || /[àèéìòù]/i.test(s) || /^[A-ZÀ-Ü][\p{L}]{2,}[…!?]?$/u.test(s))
  );
}

function files(path: string): string[] {
  if (!statSync(path).isDirectory()) return /\.tsx?$/.test(path) ? [path] : [];
  return readdirSync(path).flatMap((name) => files(join(path, name)));
}

/** Climbs over wrappers that do not change the meaning of a string (`a ? "x" : "y"`, `(x)`, …). */
function outermost(node: ts.Node): ts.Node {
  let outer = node;
  while (
    outer.parent &&
    (ts.isConditionalExpression(outer.parent) ||
      (ts.isBinaryExpression(outer.parent) && SHORT_CIRCUIT.includes(outer.parent.operatorToken.kind)) ||
      ts.isParenthesizedExpression(outer.parent) ||
      ts.isAsExpression(outer.parent) ||
      ts.isArrayLiteralExpression(outer.parent))
  ) {
    outer = outer.parent;
  }
  return outer;
}

/** Is the string in a position where it becomes operator-facing text? */
function isOperatorFacing(outer: ts.Node, source: ts.SourceFile): boolean {
  const p = outer.parent;
  if (!p) return false;
  if (ts.isJsxAttribute(p) && attributes.has(p.name.getText(source))) return true;
  if (ts.isJsxExpression(p) && (!ts.isJsxAttribute(p.parent) || attributes.has(p.parent.name.getText(source)))) {
    return true;
  }
  if (ts.isPropertyAssignment(p) && properties.has(p.name.getText(source).replace(/^['"]|['"]$/g, ""))) {
    return true;
  }
  if (ts.isReturnStatement(p)) return true;
  if (
    ts.isVariableDeclaration(p) &&
    ts.isVariableDeclarationList(p.parent) &&
    ts.isVariableStatement(p.parent.parent) &&
    p.parent.parent.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)
  ) {
    return true;
  }
  if (ts.isCallExpression(p)) {
    const callee = p.expression.getText(source);
    if (
      (/^toast(?:\.(?:success|error|info|warning|message))?$/.test(callee) && p.arguments[0] === outer) ||
      /(?:^|\.)(?:set\w*Error|setMessage|alert|confirm|prompt)$/.test(callee) ||
      /\.(?:min|max|refine|regex|email|url|length|positive|nonempty|superRefine)$/.test(callee)
    ) {
      return true;
    }
  }
  if (ts.isNewExpression(p) && p.expression.getText(source) === "UserError" && p.arguments?.[0] === outer) {
    return true;
  }
  return false;
}

export function scan(paths = ["src"]): Finding[] {
  const findings: Finding[] = [];
  for (const file of paths.flatMap(files)) {
    const name = relative(process.cwd(), resolve(file)).replaceAll("\\", "/");
    if (EXCLUSIONS.some((entry) => name === entry || name.startsWith(entry))) continue;

    const text = readFileSync(file, "utf8");
    const source = ts.createSourceFile(
      file,
      text,
      ts.ScriptTarget.Latest,
      true,
      file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
    );

    function visit(node: ts.Node) {
      let value: string | undefined;
      if (ts.isJsxText(node)) value = node.text.replace(/\s+/g, " ");
      if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isTemplateExpression(node)) {
        if (isOperatorFacing(outermost(node), source)) {
          value = ts.isTemplateExpression(node)
            ? [node.head.text, ...node.templateSpans.map((span) => span.literal.text)].join(" ")
            : node.text;
        }
      }

      if (value && phrase(value)) {
        let parent: ts.Node | undefined = node;
        let skip = false;
        while (parent && !ts.isSourceFile(parent)) {
          if (ts.isCallExpression(parent) && TRANSLATION_CALL.test(parent.expression.getText(source))) skip = true;
          if (ts.isThrowStatement(parent) && /throw\s+new\s+Error\b/.test(parent.getText(source))) skip = true;
          const leading = text.slice(parent.getFullStart(), parent.getStart(source));
          if (OPT_OUT.test(leading)) skip = true;
          parent = parent.parent;
        }
        const line = source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
        if (OPT_OUT.test(text.split("\n")[line - 2] ?? "")) skip = true;
        if (!skip) findings.push({ file: name, line, text: value.trim() });
      }
      ts.forEachChild(node, visit);
    }
    visit(source);
  }
  return findings;
}

function main(args: string[]) {
  let baseline: string | undefined;
  let write: string | undefined;
  const paths: string[] = [];
  let json = false;
  let verbose = false;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--baseline") baseline = args[++i];
    else if (args[i] === "--write-baseline") write = args[++i];
    else if (args[i] === "--json") json = true;
    else if (args[i] === "--verbose") verbose = true;
    else paths.push(args[i]);
  }

  const findings = scan(paths.length ? paths : ["src"]);
  const counts: Record<string, number> = {};
  for (const f of findings) counts[f.file] = (counts[f.file] ?? 0) + 1;
  if (write) writeFileSync(write, JSON.stringify(counts, null, 2) + "\n");

  const previous: Record<string, number> | undefined = baseline
    ? JSON.parse(readFileSync(baseline, "utf8"))
    : undefined;
  const increased = previous
    ? new Set(Object.keys(counts).filter((file) => counts[file] > (previous[file] ?? 0)))
    : new Set<string>();

  if (json) {
    console.log(JSON.stringify({ counts, total: findings.length, findings }, null, 2));
  } else {
    for (const [file, count] of Object.entries(counts).sort((a, b) => b[1] - a[1])) {
      console.log(`${count} ${file}`);
    }
    console.log(`Total: ${findings.length}`);
    if (verbose || increased.size) {
      for (const f of findings.filter((f) => verbose || increased.has(f.file))) {
        console.log(`${f.file}:${f.line} ${f.text}`);
      }
    }
  }
  if (increased.size) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main(process.argv.slice(2));
}
