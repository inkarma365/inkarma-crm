/** Path of a project page. The one place that builds it: server, emails, ICS, search and components use this. */
export function projectHref(id: string): string {
  return `/progetti/${id}`;
}

/** `/progetti?categoria=<id>&…`: the legacy work-line URLs keep their other params (the old `tipo` is now `servizio`). */
export function legacyListHref(categoryId: string, sp: Record<string, string | string[] | undefined>): string {
  const q = new URLSearchParams();
  q.append("categoria", categoryId);
  for (const [k, v] of Object.entries(sp)) {
    if (k === "categoria") continue;
    for (const one of Array.isArray(v) ? v : [v]) if (one) q.append(k === "tipo" ? "servizio" : k, one);
  }
  return `/progetti?${q.toString()}`;
}
