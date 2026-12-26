/**
 * The site's hosts, all served by this one Next.js site. app.getfalcon.co
 * held the old web app and admin.getfalcon.co the old admin; both are gone
 * (middleware.ts answers for them).
 */

/** The site's origin, where the app host and the old app and auth pages are sent. */
export const SITE_URL = (process.env.NEXT_PUBLIC_SITE_URL || "https://getfalcon.co").replace(/\/$/, "");

const hostName = (host: string | null | undefined) => (host ?? "").split(":")[0].toLowerCase();

/** True for app.getfalcon.co and app.localhost (any port). */
export function isAppHost(host: string | null | undefined): boolean {
  const name = hostName(host);
  return name === "app.getfalcon.co" || name === "app.localhost";
}

/** True for admin.getfalcon.co and admin.localhost (any port). */
export function isAdminHost(host: string | null | undefined): boolean {
  const name = hostName(host);
  return name === "admin.getfalcon.co" || name === "admin.localhost";
}
