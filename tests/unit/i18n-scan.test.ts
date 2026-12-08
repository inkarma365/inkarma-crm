import { existsSync, mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { expect, it } from "vitest";
import { scan } from "../../scripts/i18n-scan";
const baseline = "docs/i18n/scan-baseline.json";
(existsSync(baseline) ? it : it.skip)("scanner ratchet (baseline added in W1)", () => { try { execFileSync(process.execPath, ["--no-warnings", "scripts/i18n-scan.ts", "--baseline", baseline], { stdio: "pipe" }); } catch (error) { const e = error as { stdout?: Buffer }; throw new Error(e.stdout?.toString() || String(error)); } }, 60_000); // a whole-source scan: over 5 s on a loaded machine
it("finds UI expressions and respects markers and exclusions", () => {
  const dir = mkdtempSync(join(tmpdir(), "i18n-scan-"));
  try {
    const file = join(dir, "sample.tsx");
    writeFileSync(file, `const x = <div title={pending ? "Apri tutto" : "Chiudi tutto"}>{"Testo visibile"}{pending && "Caricamento…"}{pending ?? "Nessun risultato"}{\`Hai \${n} progetti\`}</div>;
toast.success(pending ? "Dominio aggiornato" : "Dominio creato");
setError("Errore grave"); setMessage("Messaggio nuovo"); alert("Attenzione ora"); confirm("Sei sicuro"); prompt("Inserisci nome");
function f() { return "Nessun elemento"; }
const options = { name: "Nome completo", summary: "Riepilogo totale", heading: "Titolo principale", text: ["Prima opzione", "Seconda opzione"] };
z.string().email("Email non valida").url("Link non valido").length(3, "Almeno 3 lettere").positive("Numero positivo").nonempty("Campo obbligatorio").superRefine("Errore speciale");
new UserError("Errore utente");
// i18n: data
const ignored = { label: "Non rilevare" };
`);
    const found = scan([file]).map((f) => f.text);
    for (const text of ["Apri tutto", "Chiudi tutto", "Testo visibile", "Caricamento…", "Nessun risultato", "Hai   progetti", "Dominio aggiornato", "Dominio creato", "Errore grave", "Messaggio nuovo", "Attenzione ora", "Sei sicuro", "Inserisci nome", "Nessun elemento", "Nome completo", "Riepilogo totale", "Titolo principale", "Prima opzione", "Seconda opzione", "Email non valida", "Link non valido", "Almeno 3 lettere", "Numero positivo", "Campo obbligatorio", "Errore speciale", "Errore utente"]) expect(found, text).toContain(text);
    expect(found).not.toContain("Non rilevare");
    expect(scan(["src/domain/news.ts"])).toEqual([]);
    const base = join(dir, "base.json");
    execFileSync(process.execPath, ["--no-warnings", "scripts/i18n-scan.ts", "--write-baseline", base, file]);
    execFileSync(process.execPath, ["--no-warnings", "scripts/i18n-scan.ts", "--baseline", base, file]);
    writeFileSync(base, "{}");
    expect(() => execFileSync(process.execPath, ["--no-warnings", "scripts/i18n-scan.ts", "--baseline", base, file], { stdio: "pipe" })).toThrow();
  } finally { rmSync(dir, { recursive: true, force: true }); }
}, 60000);
