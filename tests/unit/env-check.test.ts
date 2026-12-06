import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { productionEnvErrors } from "@/lib/env-check";

let dir = "";
beforeAll(() => {
  dir = mkdtempSync(path.join(tmpdir(), "crm-env-"));
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const good = () => ({
  NODE_ENV: "production",
  SECRETS_KEY: Buffer.alloc(32, 7).toString("base64"),
  BETTER_AUTH_SECRET: "x".repeat(32),
  BETTER_AUTH_URL: "https://crm.example.com",
  PUBLIC_BASE_URL: "https://crm.example.com",
  DATA_DIR: dir,
});

describe("productionEnvErrors", () => {
  it("a complete production env passes", () => {
    expect(productionEnvErrors(good())).toEqual([]);
  });

  it("the e2e production server env passes (http on localhost)", () => {
    const base = "http://localhost:3140";
    expect(
      productionEnvErrors({
        ...good(),
        BETTER_AUTH_SECRET: "e2e-secret-e2e-secret-e2e-secret-0000",
        BETTER_AUTH_URL: base,
        PUBLIC_BASE_URL: base,
      }),
    ).toEqual([]);
  });

  it("one Italian error per missing variable", () => {
    const errors = productionEnvErrors({ NODE_ENV: "production" });
    expect(errors).toHaveLength(5);
    for (const name of ["SECRETS_KEY", "BETTER_AUTH_SECRET", "BETTER_AUTH_URL", "PUBLIC_BASE_URL", "DATA_DIR"]) {
      expect(errors.filter((e) => e.includes(name)), name).toHaveLength(1);
    }
    expect(errors.every((e) => /non impostat/.test(e))).toBe(true);
  });

  it("SECRETS_KEY must decode to exactly 32 bytes", () => {
    for (const k of [Buffer.alloc(16).toString("base64"), Buffer.alloc(33).toString("base64"), "not base64!!", "  "]) {
      const e = productionEnvErrors({ ...good(), SECRETS_KEY: k });
      expect(e, k).toHaveLength(1);
      expect(e[0]).toMatch(/SECRETS_KEY/);
    }
  });

  it("BETTER_AUTH_SECRET needs at least 32 characters", () => {
    expect(productionEnvErrors({ ...good(), BETTER_AUTH_SECRET: "x".repeat(31) })[0]).toMatch(/BETTER_AUTH_SECRET.*32/);
  });

  it("URLs: valid; PUBLIC_BASE_URL https (http only on localhost)", () => {
    expect(productionEnvErrors({ ...good(), BETTER_AUTH_URL: "crm.example.com" })[0]).toMatch(/BETTER_AUTH_URL/);
    expect(productionEnvErrors({ ...good(), PUBLIC_BASE_URL: "http://crm.example.com" })[0]).toMatch(/PUBLIC_BASE_URL.*https/);
    expect(productionEnvErrors({ ...good(), PUBLIC_BASE_URL: "ftp://crm.example.com" })[0]).toMatch(/PUBLIC_BASE_URL/);
    expect(productionEnvErrors({ ...good(), PUBLIC_BASE_URL: "http://127.0.0.1:3000" })).toEqual([]);
  });

  it("BETTER_AUTH_URL must be https too (secure cookies), http only on localhost", () => {
    expect(productionEnvErrors({ ...good(), BETTER_AUTH_URL: "http://crm.example.com" })[0]).toMatch(/BETTER_AUTH_URL.*https/);
    expect(productionEnvErrors({ ...good(), BETTER_AUTH_URL: "http://localhost:3140" })).toEqual([]);
  });

  it("TRUSTED_PROXY_HOPS, when set, is a whole number from 0 to 10", () => {
    for (const v of ["0", "1", "2", " 1 "]) expect(productionEnvErrors({ ...good(), TRUSTED_PROXY_HOPS: v }), v).toEqual([]);
    for (const v of ["-1", "abc", "1.5", "11"]) expect(productionEnvErrors({ ...good(), TRUSTED_PROXY_HOPS: v })[0], v).toMatch(/TRUSTED_PROXY_HOPS/);
  });

  it("DATA_DIR must exist, be a directory and be writable", () => {
    expect(productionEnvErrors({ ...good(), DATA_DIR: path.join(dir, "missing") })[0]).toMatch(/DATA_DIR.*non esiste/);
    const file = path.join(dir, "file.txt");
    writeFileSync(file, "x");
    expect(productionEnvErrors({ ...good(), DATA_DIR: file })[0]).toMatch(/DATA_DIR.*cartella/);
    if (process.platform !== "win32") {
      const ro = mkdtempSync(path.join(dir, "ro-"));
      chmodSync(ro, 0o500);
      if (process.getuid?.() !== 0) expect(productionEnvErrors({ ...good(), DATA_DIR: ro })[0]).toMatch(/DATA_DIR.*scrivibile/);
      chmodSync(ro, 0o700);
    }
  });
});

describe("productionEnvErrors: file archives", () => {
  const hetzner = {
    HETZNER_WEBDAV_URL: "https://u123456.your-storagebox.de",
    HETZNER_WEBDAV_USER: "u123456",
    HETZNER_WEBDAV_PASS: "una-password-qualsiasi",
    HETZNER_WEBDAV_ROOT: "/crm-file",
  };

  it("none, or all four Hetzner variables, pass", () => {
    expect(productionEnvErrors(good())).toEqual([]);
    expect(productionEnvErrors({ ...good(), ...hetzner })).toEqual([]);
    expect(productionEnvErrors({ ...good(), ...hetzner, FILES_MAX_UPLOAD_MB: "8192", FILES_LOCAL_ROOT: dir })).toEqual([]);
  });

  it("a partial Hetzner configuration names what is missing, never a value", () => {
    for (const drop of Object.keys(hetzner)) {
      const env = { ...good(), ...hetzner, [drop]: "" };
      const errors = productionEnvErrors(env);
      expect(errors, drop).toHaveLength(1);
      expect(errors[0]).toContain(drop);
      expect(errors[0]).not.toContain("una-password-qualsiasi");
    }
    expect(productionEnvErrors({ ...good(), HETZNER_WEBDAV_USER: "solo-utente" })).toHaveLength(1);
  });

  it("the URL must be https (loopback excepted) and the root a real folder", () => {
    expect(productionEnvErrors({ ...good(), ...hetzner, HETZNER_WEBDAV_URL: "http://u123456.your-storagebox.de" }).join()).toMatch(/HETZNER_WEBDAV_URL/);
    expect(productionEnvErrors({ ...good(), ...hetzner, HETZNER_WEBDAV_URL: "non un indirizzo" }).join()).toMatch(/HETZNER_WEBDAV_URL/);
    expect(productionEnvErrors({ ...good(), ...hetzner, HETZNER_WEBDAV_URL: "http://localhost:8080" })).toEqual([]);
    for (const root of ["/", "//", "/./", "/a/../b", ".."]) {
      expect(productionEnvErrors({ ...good(), ...hetzner, HETZNER_WEBDAV_ROOT: root }).join(), root).toMatch(/HETZNER_WEBDAV_ROOT/);
    }
  });

  it("FILES_MAX_UPLOAD_MB and FILES_LOCAL_ROOT are validated when set", () => {
    for (const v of ["0", "-5", "1.5", "tanti", "10GB"]) {
      expect(productionEnvErrors({ ...good(), FILES_MAX_UPLOAD_MB: v }).join(), v).toMatch(/FILES_MAX_UPLOAD_MB/);
    }
    expect(productionEnvErrors({ ...good(), FILES_LOCAL_ROOT: "relativa/cartella" }).join()).toMatch(/FILES_LOCAL_ROOT/);
  });
});
