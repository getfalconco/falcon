import { adminPaths } from "@/lib/admin/server";

/** Where the panel lives on this host: /kestrel on the admin host, /admin/kestrel on localhost. */
export function kestrelBase(): string {
  return adminPaths().home === "/" ? "/kestrel" : "/admin/kestrel";
}
