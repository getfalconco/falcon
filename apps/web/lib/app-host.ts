/**
 * The site's hosts, all served by this one Next.js site: getfalcon.co has the
 * marketing pages and app.getfalcon.co the web app (app/app). The old admin's
 * admin.getfalcon.co is gone. middleware.ts answers for each host.
 */

/** The site's origin, where the old auth pages are sent. */
export const SITE_URL = (process.env.NEXT_PUBLIC_SITE_URL || "https://getfalcon.co").replace(/\/$/, "");

/** The web app's address. */
export const APP_URL = "https://app.getfalcon.co";

/** Nothing but a name and a port, as in "app.localhost:3000": a header can also hold "app.getfalcon.co:80@evil.com". */
const hostName = (host: string | null | undefined) => /^([a-z0-9.-]+)(:\d{1,5})?$/i.exec(host ?? "")?.[1].toLowerCase() ?? "";

/** True for app.getfalcon.co and app.localhost (any port). */
export function isAppHost(host: string | null | undefined): boolean {
  const name = hostName(host);
  return name === "app.getfalcon.co" || name === "app.localhost";
}

/** True for a development server opened without a host name of its own. */
export function isLocalHost(host: string | null | undefined): boolean {
  const name = hostName(host);
  return name === "localhost" || name === "127.0.0.1";
}

/** True for admin.getfalcon.co and admin.localhost (any port). */
export function isAdminHost(host: string | null | undefined): boolean {
  const name = hostName(host);
  return name === "admin.getfalcon.co" || name === "admin.localhost";
}
