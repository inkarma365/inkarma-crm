/** Base64 AES key from SECRETS_KEY (used by the file shares); throws a clear error if missing/invalid. */
export function getSecretsKey(): string {
  const k = process.env.SECRETS_KEY;
  if (!k) throw new Error("SECRETS_KEY non configurata (32 byte in base64)");
  if (Buffer.from(k, "base64").length !== 32) {
    throw new Error("SECRETS_KEY non valida: deve essere di 32 byte in base64");
  }
  return k;
}
