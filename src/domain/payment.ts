/**
 * Payments of renewals and services. Pure and free of database imports: client components use it.
 */

export const PAYMENT_METHODS = ["bonifico", "carta", "sdd", "paypal", "contanti", "altro"] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

export const PAYMENT_METHOD_LABELS: Record<PaymentMethod, string> = {
  bonifico: "Bonifico",
  carta: "Carta",
  sdd: "Addebito SEPA (SDD)",
  paypal: "PayPal",
  contanti: "Contanti",
  altro: "Altro",
};

export const PAYMENT_METHOD_OPTIONS = PAYMENT_METHODS.map((value) => ({ value, label: PAYMENT_METHOD_LABELS[value] }));

/** `null` in the database means nothing was recorded, not «unpaid». */
export const PAYMENT_STATUSES = ["pagato", "da_incassare"] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

export const PAYMENT_NOTE_MAX = 500;
export const PAYMENT_INSTRUCTIONS_MAX = 500;

/** Text of `{{pagamento}}`: «Metodo: istruzioni» for each method of the listed items that has them. */
export function paymentInstructionsText(
  methods: readonly (PaymentMethod | null | undefined)[],
  instructions: Partial<Record<PaymentMethod, string>>,
): string {
  const wanted = new Set(methods);
  return PAYMENT_METHODS.flatMap((method) => {
    const text = instructions[method]?.trim();
    return wanted.has(method) && text ? [`${PAYMENT_METHOD_LABELS[method]}: ${text}`] : [];
  }).join("\n");
}
