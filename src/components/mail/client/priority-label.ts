import type { Priority } from "@/domain/mail/types";

/**
 * The name of a priority (0..3) from the `labels` catalog. The catalog types only reach string keys
 * and the priorities are numbers, so the key is built here once and the runtime lookup does the rest.
 */
export const priorityLabel = (tl: (key: never) => string, priority: Priority): string => tl(`mail.priority.${priority}` as never);
