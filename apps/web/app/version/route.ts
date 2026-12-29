/** /version on the site and the app: the commit this build was made from. The deploy checks with it that the new version is live. */
export const dynamic = "force-dynamic";

export function GET() {
  return new Response(process.env.FALCON_VERSION, { headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
}
