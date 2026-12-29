/**
 * /emails/stop, where the links in our emails lead. Open without an account: the code in the address is enough, and all it
 * can do is switch emails off. GET shows a page with one button, for programs that check mails open every link in them.
 * POST does it, also when a mail program sends it by itself (RFC 8058, List-Unsubscribe-Post). Not a page of the app: a
 * page could not answer POST. Nothing here says whether a code is somebody's.
 */
import { visitorOf } from "@/lib/auth/limit";
import { supabaseFor } from "@/lib/auth/client";
import { hostOf } from "@/lib/auth/paths";
import { ALL_KINDS, KINDS, readStop, stopPath, type Kind } from "@/lib/emails/kinds";
import { report } from "@/lib/report";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const listed = (kinds: Kind[]) => new Intl.ListFormat("en").format(kinds.map((k) => KINDS[k].of));

/** Our own words only, so nothing has to be escaped: of the address only what readStop knows comes back. */
function page(title: string, text: string, more = "", status = 200): Response {
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>Falcon</title>
<link rel="icon" href="/brand/wing-dark-32.png">
<style>
*{box-sizing:border-box}
body{display:flex;min-height:100vh;min-height:100dvh;margin:0;padding:40px 8px 8px;background:#141414;color:#1c1c1c;font:13px/1.4 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif}
main{display:flex;flex:1;min-width:0;border:8px solid #f1f1f1;border-radius:12px;background:#fafaf8}
div{width:100%;max-width:352px;margin:auto;padding:32px 16px}
img{display:block}
h1{margin:16px 0 0;font-size:20px;font-weight:600;letter-spacing:-.015em}
p{margin:8px 0 0;color:#4d4d4d}
button{width:100%;height:44px;margin-top:18px;border:0;border-radius:8px;background:#1c1c1c;color:#fafaf8;font:inherit;font-size:14px;font-weight:500;cursor:pointer}
button:hover{background:#363636}
a{color:#1c1c1c;text-underline-offset:3px}
button:focus-visible,a:focus-visible{outline:2px solid #4d4d4d;outline-offset:2px}
.more{margin-top:18px}
</style>
</head>
<body><main><div>
<img src="/brand/wing-dark-20.png" srcset="/brand/wing-dark-40.png 2x" width="20" height="20" alt="">
<h1>${title}</h1>
<p>${text}</p>
${more}
</div></main></body>
</html>
`;
  return new Response(html, { status, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex, nofollow" } });
}

const CHOOSE = `<p class="more"><a href="/account">Choose which emails you get</a></p>`;
const BROKEN = () => page("This link is not complete", "Open it from the email again, or choose your emails on your account page.", CHOOSE, 400);

export async function GET(request: Request): Promise<Response> {
  const asked = readStop(new URL(request.url).searchParams);
  if (!asked) return BROKEN();
  const button = `<form method="post" action="${stopPath(asked.code, asked.kinds).replaceAll("&", "&amp;")}"><button type="submit">${asked.kinds.length === ALL_KINDS.length ? "Stop all of them" : `Stop ${listed(asked.kinds)}`}</button></form>`;
  return page("Stop these emails", `This switches off ${listed(asked.kinds)}. You do not need to sign in.`, button + CHOOSE);
}

/** What is posted is not read: the address says all of it. */
export async function POST(request: Request): Promise<Response> {
  const asked = readStop(new URL(request.url).searchParams);
  if (!asked) return BROKEN();
  // No session: whoever is signed in here may not be the one who got the mail.
  const client = supabaseFor(hostOf(request.headers), visitorOf(request.headers), { getAll: () => [], setAll: () => {} });
  const { error } = await client.rpc("stop_demo_emails", { code: asked.code, kinds: asked.kinds });
  if (error) {
    // Too many from one address (limit.ts) is no error of ours.
    if (String(error.code) !== "429") await report("Stopping emails from a link", error);
    return page("That did not work", "Nothing was changed. Try again in a few minutes.", CHOOSE, 503);
  }
  return page("Done", `Switched off: ${listed(asked.kinds)}. A mail that was already on its way can still arrive.`, CHOOSE);
}
