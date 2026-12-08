export const PLURAL = Symbol.for("crm.i18n.plural");

export type Plural = {
  readonly [PLURAL]: true;
  readonly one: string;
  readonly other: string;
  readonly few?: string;
};

export function plural<const T extends { one: string; other: string; few?: string }>(
  forms: T,
): Readonly<T & { [PLURAL]: true }> {
  return Object.freeze({ [PLURAL]: true as const, ...forms });
}

export type Translation<T> = T extends Plural
  ? {
      readonly [PLURAL]: true;
      readonly one: string;
      readonly few: string;
      readonly other: string;
    }
  : T extends string
    ? string
    : { readonly [K in keyof T]: Translation<T[K]> };

export type Namespace<T> = Readonly<{ name: string; it: T; hr: Translation<T> }>;

type Exact<A, B> = A extends object
  ? A & Record<Exclude<keyof A, keyof B>, never> & { [K in keyof A & keyof B]: Exact<A[K], B[K]> }
  : A;

export function defineMessages<const T, const H extends Translation<T>>(
  name: string,
  it: T,
  hr: H & Exact<H, Translation<T>>,
): Namespace<T> {
  return Object.freeze({ name, it, hr });
}
