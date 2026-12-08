import { z } from "zod";
import { DEFAULT_LOCALE, LOCALES } from "../i18n/locales.ts";
import { vmsg } from "../i18n/zod.ts";
import domainMsg from "../i18n/messages/server-domain.ts";

export type Role = "admin" | "user";
export const ROLE_LABELS: Record<Role, string> = { admin: "Amministratore", user: "Operatore" };

/** Better Auth's default minimum (emailAndPassword.minPasswordLength). */
export const PASSWORD_MIN = 8;
export const PASSWORD_MAX = 128;

export const PASSWORD_SHORT = vmsg(domainMsg, "users.passwordShort", { min: PASSWORD_MIN });
export const PASSWORD_LONG = vmsg(domainMsg, "users.passwordLong", { max: PASSWORD_MAX });
export const passwordSchema = z.string().min(PASSWORD_MIN, PASSWORD_SHORT).max(PASSWORD_MAX, PASSWORD_LONG);

/** A person's display name: trimmed, inner spaces collapsed, 2–80 characters. */
export const personNameSchema = z
  .string()
  .transform((s) => s.trim().replace(/\s+/g, " "))
  .pipe(z.string().min(1, vmsg(domainMsg, "users.nameRequired")).min(2, vmsg(domainMsg, "users.nameShort")).max(80, vmsg(domainMsg, "users.nameLong")));

export const newUserSchema = z.object({
  name: personNameSchema,
  email: z.string().trim().toLowerCase().pipe(z.email(vmsg(domainMsg, "users.emailInvalid"))),
  password: passwordSchema,
  role: z.enum(["admin", "user"], { error: vmsg(domainMsg, "users.roleInvalid") }),
  locale: z.enum(LOCALES, { error: vmsg(domainMsg, "users.localeInvalid") }).default(DEFAULT_LOCALE),
});

/** Interface language of a user (profile and admin change). */
export const localeSchema = z.enum(LOCALES, { error: vmsg(domainMsg, "users.localeInvalid") });
export type NewUserInput = z.input<typeof newUserSchema>;

export const passwordChangeSchema = z
  .object({
    currentPassword: z.string().min(1, vmsg(domainMsg, "users.currentPassword")),
    newPassword: passwordSchema,
    confirm: z.string(),
    revokeOtherSessions: z.boolean(),
  })
  .refine((v) => v.newPassword === v.confirm, { message: vmsg(domainMsg, "users.mismatch"), path: ["confirm"] })
  .refine((v) => v.newPassword !== v.currentPassword, {
    message: vmsg(domainMsg, "users.sameAsCurrent"),
    path: ["newPassword"],
  });
export type PasswordChangeInput = z.input<typeof passwordChangeSchema>;

// No 0/O, 1/l/I: the password is read aloud or copied by hand.
const ALPHABET = "abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";

/** Temporary password like "k7Rm-Pq2x-Wd9a" (≈71 bits), from the Web Crypto RNG. */
export function generatePassword(groups = 3, size = 4): string {
  const n = groups * size;
  const limit = 256 - (256 % ALPHABET.length); // rejection sampling: no modulo bias
  const out: string[] = [];
  while (out.length < n) {
    for (const b of crypto.getRandomValues(new Uint8Array(n * 2))) {
      if (out.length === n) break;
      if (b < limit) out.push(ALPHABET[b % ALPHABET.length]);
    }
  }
  const parts: string[] = [];
  for (let g = 0; g < groups; g++) parts.push(out.slice(g * size, g * size + size).join(""));
  return parts.join("-");
}
