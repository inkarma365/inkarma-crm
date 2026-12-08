/** Typing recipients. Pure. */
import { dedupeAddresses, parseAddressList } from "@/domain/mail/addresses";
import type { Address } from "@/domain/mail/types";

/** Adds what was typed or pasted to the list; `rest` is what is not an address and stays in the field. */
export function commitRecipients(list: Address[], text: string): { list: Address[]; rest: string } {
  const { addresses, invalid } = parseAddressList(text);
  return { list: addresses.length ? dedupeAddresses([...list, ...addresses]) : list, rest: invalid.join(", ") };
}
