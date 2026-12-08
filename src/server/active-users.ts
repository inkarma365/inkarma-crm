import { and, or, isNull, eq } from "drizzle-orm";
import type { Db } from "@/db/client";
import { user } from "@/db/schema";

/** Ids of the people whose `banned` flag is not true (service accounts of the API are never assignable). */
export function getActiveUserIds(db: Db): string[] {
  return db
    .select({ id: user.id })
    .from(user)
    .where(and(or(isNull(user.banned), eq(user.banned, false)), eq(user.isService, false)))
    .all()
    .map((u) => u.id);
}
