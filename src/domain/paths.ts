/** Path of a project page. The one place that builds it: server, emails, ICS, search and components use this. */
export function projectHref(id: string): string {
  return `/progetti/${id}`;
}
