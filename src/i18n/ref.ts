import type { Namespace } from "./define.ts";
import { tFor, type Params, type TextKey } from "./translate.ts";
import type { Locale } from "./locales.ts";

// References are server-local: namespace plural symbols do not survive RSC or JSON serialization.
// Only text keys are supported.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type MessageRef = { ns: Namespace<any>; key: string; params?: Params };

export function ref<T>(ns: Namespace<T>, key: TextKey<T>, params?: Params): MessageRef {
  return { ns, key, params };
}

export function renderRef(reference: MessageRef, locale: Locale): string {
  return tFor(reference.ns, locale)(reference.key, reference.params);
}
