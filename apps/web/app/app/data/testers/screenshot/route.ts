/** A picture that somebody sent with their feedback: GET /data/testers/screenshot?id=12 on the app host. For the owner only. */
import { requireOwner } from "@/lib/auth/server";
import { read } from "@/lib/falcon/db";
import { report } from "@/lib/report";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NOTHING = { status: 404, headers: { "Cache-Control": "private, no-store" } };

export async function GET(request: Request): Promise<Response> {
  await requireOwner();
  const id = new URL(request.url).searchParams.get("id") ?? "";
  if (!/^\d{1,15}$/.test(id)) return new Response(null, NOTHING);
  const rows = await read<{ picture: Buffer | null }>("select falcon.site_screenshot($1) as picture", [id]).catch((e) => report("Testers page, a screenshot", e));
  const picture = rows?.[0]?.picture;
  if (!picture) return new Response(null, NOTHING);
  // Somebody else's file: only ever a picture to the browser, whatever is in it.
  return new Response(new Uint8Array(picture), {
    headers: {
      "Content-Type": "image/jpeg",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; sandbox",
      "Content-Disposition": `inline; filename="screenshot-${id}.jpg"`,
      "Cache-Control": "private, no-store",
    },
  });
}
