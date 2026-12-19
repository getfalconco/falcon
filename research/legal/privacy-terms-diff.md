# Privacy and Terms diff (1379dc9, 2218c84)

Commits:
- 2218c84 Account deletion clears non-cascading rows; drop the legacy error route; privacy retention
- 1379dc9 Privacy and Terms: describe the web app, Falcon AI storage, feedback, current processors

```diff
diff --git a/apps/web/.env.example b/apps/web/.env.example
index 1537ea5..0188a24 100644
--- a/apps/web/.env.example
+++ b/apps/web/.env.example
@@ -30,11 +30,6 @@ RESEND_FROM_NAME=Falcon
 NEXT_PUBLIC_MAC_DOWNLOAD_URL=
 NEXT_PUBLIC_WINDOWS_DOWNLOAD_URL=
 
-# Falcon error-log Discord (server only — /api/falcon-error). Never NEXT_PUBLIC_*.
-# Same URL as research-worker / repo-root .env. Alias is for Netlify if the
-# worker name isn't set there yet. Do not use DISCORD_WEBHOOK_URL (git logs).
-DISCORD_ERROR_LOG_WEBHOOK_URL=
-FALCON_ERROR_LOG_WEBHOOK_URL=
 # Member feedback Discord (server only, /api/feedback, lib/feedback.ts). Never NEXT_PUBLIC_*.
 # Unset: the banner's Send Feedback form says feedback isn't available yet.
 FEEDBACK_DISCORD_WEBHOOK_URL=
diff --git a/apps/web/app/api/account/delete/route.ts b/apps/web/app/api/account/delete/route.ts
index baa905f..6d2becc 100644
--- a/apps/web/app/api/account/delete/route.ts
+++ b/apps/web/app/api/account/delete/route.ts
@@ -17,8 +17,25 @@ export const revalidate = 0;
  * the engine through /service/delete-user-data). If the tasks cannot be
  * recorded, the account is not deleted, so nothing is left behind without a
  * record.
+ *
+ * Rows keyed to the user WITHOUT an ON DELETE CASCADE to auth.users are
+ * removed here explicitly (checked against the live schema, 2026-12-12):
+ *   - public.desk_usage (Falcon AI daily spend and request counts), after the
+ *     auth user is gone, so a failed delete keeps the member's budget;
+ *   - admin_invites.claimed_email for invites this user claimed (claimed_by
+ *     is set null by its FK, the email would stay), before the auth user goes;
+ *   - the profile photo in the private `avatars` bucket (storage objects never
+ *     cascade), after the auth user is gone.
+ * The invite step failing stops the deletion (nothing deleted yet). The
+ * usage rows and the photo are best effort once the account is deleted: a
+ * failure is logged with the user id for a manual cleanup, never reported as
+ * a failed deletion. account_deletion_tasks keeps its rows on purpose (it is the record
+ * of cleanups still owed).
  */
 
+/** Profile photo paths a member can have (lib/account/avatar.ts, migrations/20261124_avatars_bucket.sql). */
+const AVATAR_PATHS = (userId: string) => ["png", "jpg", "webp"].map((ext) => `${userId}/avatar.${ext}`);
+
 type CleanupStatus = "done" | "none" | "queued" | "unavailable";
 
 function isMissingTable(error: { code?: string; message?: string } | null): boolean {
@@ -79,7 +96,14 @@ export async function POST(request: Request) {
       );
     }
 
-    // 3. The auth user, last. Its sessions and every row keyed to it
+    // 3. Invites this user claimed keep no email once the account is gone (claimed_by goes null by its FK).
+    const { error: inviteError } = await admin.from("admin_invites").update({ claimed_email: null }).eq("claimed_by", userId);
+    if (inviteError && !isMissingTable(inviteError)) {
+      console.error("[account/delete] admin_invites", inviteError.code ?? inviteError.message);
+      return NextResponse.json({ error: "Could not reach your account's data. Nothing was deleted. Try again later." }, { status: 503 });
+    }
+
+    // 4. The auth user, last. Its sessions and every row keyed to it
     // (on delete cascade, including the stored SnapTrade secret) go with it.
     await admin.auth.admin.signOut(token, "global").catch(() => undefined);
     const { error: deleteError } = await admin.auth.admin.deleteUser(userId);
@@ -94,6 +118,16 @@ export async function POST(request: Request) {
       throw deleteError;
     }
 
+    // 5. What has no cascade to auth.users: Falcon AI usage rows and the profile photo. Best effort, logged for a manual cleanup.
+    const { error: usageError } = await admin.from("desk_usage").delete().eq("user_id", userId);
+    if (usageError && !isMissingTable(usageError)) {
+      console.error("[account/delete] desk_usage left for manual cleanup", userId, usageError.code ?? usageError.message);
+    }
+    const { error: avatarError } = await admin.storage.from("avatars").remove(AVATAR_PATHS(userId));
+    if (avatarError && !/not found|does not exist/i.test(avatarError.message)) {
+      console.error("[account/delete] avatar left for manual cleanup", userId, avatarError.message);
+    }
+
     const cleanup: { snaptrade: CleanupStatus; engine: CleanupStatus } = {
       snaptrade: snaptradeUserId ? "queued" : "none",
       engine: "queued",
diff --git a/apps/web/app/api/falcon-error/route.ts b/apps/web/app/api/falcon-error/route.ts
deleted file mode 100644
index fbd4419..0000000
--- a/apps/web/app/api/falcon-error/route.ts
+++ /dev/null
@@ -1,193 +0,0 @@
-import { NextResponse } from "next/server";
-import { getSupabaseAdmin } from "@/lib/supabase-admin";
-import { clientIp, rateLimit } from "@/lib/rate-limit";
-import { logIdentity, scrubLogText, scrubLogUrl } from "@/lib/log-identity";
-
-/**
- * Client-side Falcon errors (especially FAL-NET-01 / FAL-JOB-03) never reach
- * apps/research-worker, so Discord must be posted from this Netlify/Next route.
- *
- * Server-only webhook env (never EXPO_PUBLIC_* / NEXT_PUBLIC_*):
- *   DISCORD_ERROR_LOG_WEBHOOK_URL  — same name as research-worker / root .env
- *   FALCON_ERROR_LOG_WEBHOOK_URL   — alias if Netlify isn't using the worker name yet
- *
- * Never DISCORD_WEBHOOK_URL (that's git push/pull).
- *
- * Optional, server-only:
- *   ERROR_LOG_ID_SALT  secret used to turn the reporter's user id into a stable
- *                      pseudonym (lib/log-identity hashedUserId). Without it the
- *                      line falls back to a masked email (k***@yahoo.com).
- *
- * The line never carries a name, a full email, a token or an IP address.
- */
-
-export const dynamic = "force-dynamic";
-export const revalidate = 0;
-export const runtime = "nodejs";
-
-const CORS = {
-  "Access-Control-Allow-Origin": "*",
-  "Access-Control-Allow-Methods": "POST, OPTIONS",
-  "Access-Control-Allow-Headers": "Content-Type, Authorization",
-};
-
-const SKIP_PREFIXES = ["FAL-AUTH-", "FAL-REQ-"];
-const CODE_RE = /^FAL-[A-Z]+-\d+$/;
-const SAMPLE_PLACEHOLDER_EMAIL = "trail@getfalcon.co";
-
-function webhookUrl(): string {
-  return (
-    process.env.DISCORD_ERROR_LOG_WEBHOOK_URL?.trim() ||
-    process.env.FALCON_ERROR_LOG_WEBHOOK_URL?.trim() ||
-    ""
-  );
-}
-
-function json(body: unknown, status = 200): NextResponse {
-  return NextResponse.json(body, { status, headers: CORS });
-}
-
-function errorLogSalt(): string | null {
-  return process.env.ERROR_LOG_ID_SALT?.trim() || null;
-}
-
-function looksLikeRealEmail(value: string | null | undefined): value is string {
-  if (!value) return false;
-  const email = value.trim();
-  return email.includes("@") && !email.startsWith("(");
-}
-
-function isPlaceholderEmail(value: string): boolean {
-  const email = value.trim();
-  if (!email || email.startsWith("(")) return true;
-  if (/^\(mobile/i.test(email)) return true;
-  if (email.toLowerCase() === SAMPLE_PLACEHOLDER_EMAIL) return true;
-  return false;
-}
-
-function formatLine(input: {
-  code: string;
-  message: string;
-  ticker: string | null;
-  client: string;
-  apiUrl: string | null;
-  who: string;
-}): string {
-  const parts = [input.code, `user: ${input.who}`];
-  const ticker = scrubLogText(input.ticker);
-  if (ticker) parts.push(`ticker: ${ticker}`);
-  if (input.client) parts.push(`client: ${scrubLogText(input.client)}`);
-  const api = scrubLogUrl(input.apiUrl);
-  if (api) parts.push(`api: ${api}`);
-  const message = scrubLogText(input.message).slice(0, 400);
-  if (message) parts.push(message);
-  return parts.join(" · ").slice(0, 1800);
-}
-
-function bearerToken(request: Request): string | null {
-  const header = request.headers.get("authorization") ?? "";
-  const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
-  return token.length > 0 ? token : null;
-}
-
-/**
- * Unverified email a client put in the body. Only ever logged masked, and
- * names in the body are ignored outright.
- */
-function emailFromBody(user: Record<string, unknown>): string | null {
-  const rawEmail = typeof user.email === "string" ? user.email.trim() : "";
-  return looksLikeRealEmail(rawEmail) && !isPlaceholderEmail(rawEmail)
-    ? rawEmail.slice(0, 120)
-    : null;
-}
-
-/** JWT identity wins. Missing admin config must not block Discord. */
-async function identityFromJwt(
-  request: Request,
-): Promise<{ userId: string; email: string | null } | null> {
-  const token = bearerToken(request);
-  if (!token) return null;
-
-  try {
-    const admin = getSupabaseAdmin();
-    const { data, error } = await admin.auth.getUser(token);
-    if (error || !data.user) return null;
-    const email = data.user.email?.trim() || null;
-    return { userId: data.user.id, email: looksLikeRealEmail(email) ? email : null };
-  } catch {
-    return null;
-  }
-}
-
-export async function OPTIONS() {
-  return new NextResponse(null, { status: 204, headers: CORS });
-}
-
-export async function POST(request: Request) {
-  // Public + CORS-open relay to a Discord webhook — cap per IP to stop spam.
-  const limit = rateLimit(`falcon-error:${clientIp(request)}`, {
-    limit: 20,
-    windowMs: 60_000,
-  });
-  if (!limit.ok) {
-    return json({ error: "rate_limited" }, 429);
-  }
-
-  let body: unknown;
-  try {
-    body = await request.json();
-  } catch {
-    return json({ error: "unreadable" }, 400);
-  }
-
-  const row = body && typeof body === "object" ? (body as Record<string, unknown>) : {};
-  const code = typeof row.code === "string" ? row.code.trim() : "";
-  if (!CODE_RE.test(code)) {
-    return json({ error: "code required" }, 400);
-  }
-  if (SKIP_PREFIXES.some((prefix) => code.startsWith(prefix))) {
-    return json({ ok: true, skipped: true });
-  }
-
-  const user =
-    row.user && typeof row.user === "object" ? (row.user as Record<string, unknown>) : {};
-  const fromJwt = await identityFromJwt(request);
-  // A verified session gets the salted id tag (or its masked email without a
-  // salt). An unverified body email is only ever shown masked.
-  const who = fromJwt
-    ? logIdentity({ userId: fromJwt.userId, email: fromJwt.email }, errorLogSalt())
-    : logIdentity({ email: emailFromBody(user) }, null);
-  const line = formatLine({
-    code,
-    message: typeof row.message === "string" ? row.message : "",
-    ticker: typeof row.ticker === "string" ? row.ticker.trim().slice(0, 16) : null,
-    client: typeof row.client === "string" ? row.client.trim().slice(0, 32) : "mobile",
-    apiUrl: typeof row.apiUrl === "string" ? row.apiUrl.trim() : null,
-    who,
-  });
-
-  const hook = webhookUrl();
-  if (!hook) {
-    console.warn(
-      "[api/falcon-error] no DISCORD_ERROR_LOG_WEBHOOK_URL or FALCON_ERROR_LOG_WEBHOOK_URL",
-    );
-    return json({ ok: true, forwarded: false });
-  }
-
-  try {
-    const res = await fetch(hook, {
-      method: "POST",
-      headers: { "Content-Type": "application/json" },
-      // No pings: client text must never reach @everyone or a role.
-      body: JSON.stringify({ content: line, allowed_mentions: { parse: [] } }),
-    });
-    if (!res.ok) {
-      const text = await res.text().catch(() => "");
-      console.warn("[api/falcon-error] discord failed", res.status, text.slice(0, 200));
-    }
-  } catch (err) {
-    console.warn("[api/falcon-error] discord fetch", err instanceof Error ? err.message : err);
-  }
-
-  return json({ ok: true });
-}
diff --git a/apps/web/app/privacy/content.tsx b/apps/web/app/privacy/content.tsx
index caeb8e1..786f65b 100644
--- a/apps/web/app/privacy/content.tsx
+++ b/apps/web/app/privacy/content.tsx
@@ -2,10 +2,9 @@ import { A, Fact, H3, LI, Mail, P, Table, Term, UL, type LegalSectionDef } from
 
 /**
  * The Privacy Policy. Every practice described here was checked against the
- * code that carries it out (apps/web, apps/desktop, apps/research-worker,
- * apps/falcon-engine) and against the desktop app's Settings, Privacy pane,
- * which lists the same recipients from the same code. When one changes, change
- * the other.
+ * code that carries it out in apps/web (the website, the web app at
+ * app.getfalcon.co, its API routes, Netlify functions and Supabase
+ * migrations). When the code changes, change this text with it.
  *
  * Section ids are anchors linked from elsewhere (#categories, #retention,
  * #applicants, #cookies); never rename one.
@@ -15,14 +14,14 @@ export const PRIVACY_INTRO = (
   <>
     <P>
       This Privacy Policy explains how <Fact k="entityName" /> (&quot;Falcon&quot;, &quot;we&quot;, &quot;us&quot;)
-      collects, uses, shares and protects personal data when you use the Falcon desktop application, the website at
-      getfalcon.co, our waitlist and early-access programme, and the services that power them (together, the
-      &quot;Service&quot;). It also covers people who apply to work with us.
+      collects, uses, shares and protects personal data when you use the Falcon web app at app.getfalcon.co, the
+      website at getfalcon.co, our waitlist and early-access programme, and the services that power them (together,
+      the &quot;Service&quot;). It also covers people who apply to work with us.
     </P>
     <P>
-      In short: we collect what we need to run your account and the features you use; most working data stays on your
-      own computer; we do not sell your personal data or use it for advertising; and the AI features send the minimum
-      needed to the model provider, without your name or email.
+      In short: we collect what we need to run your account and the features you use, and store it with your account
+      on our servers; we do not sell your personal data or use it for advertising; and the AI features send what they
+      need to our model provider, without your name or email address.
     </P>
   </>
 );
@@ -64,8 +63,9 @@ export const PRIVACY_SECTIONS: readonly LegalSectionDef[] = [
     body: (
       <>
         <P>
-          What we hold depends on how you use Falcon. Much of the desktop app&apos;s working data is kept only on your
-          computer and never reaches us; where that is the case we say so.
+          What we hold depends on how you use Falcon. Most of what you do in the web app is stored with your account on
+          our servers. Some settings are kept only in your browser and never reach us; where that is the case we say
+          so.
         </P>
 
         <H3>Account and sign-in</H3>
@@ -79,6 +79,11 @@ export const PRIVACY_SECTIONS: readonly LegalSectionDef[] = [
           <LI>
             <Term>One-time codes:</Term> sign-up confirmation and password reset use codes emailed to you.
           </LI>
+          <LI>
+            <Term>Signed-in sessions:</Term> our authentication provider keeps a record of each session (when it
+            started and was last used, the device and browser it came from, and the IP address it reports), so Settings
+            can show where you are logged in and log you out of all devices.
+          </LI>
         </UL>
 
         <H3>Early-access application</H3>
@@ -98,61 +103,52 @@ export const PRIVACY_SECTIONS: readonly LegalSectionDef[] = [
         <H3>Profile and onboarding</H3>
         <UL>
           <LI>
-            Your name, what Falcon should call you, and any instructions you write in your profile. Profile
-            instructions are stored with your account and are not currently used by any feature.
+            Your full name, what Falcon should call you, and what best describes your work, which you can edit in
+            Settings, Account.
           </LI>
           <LI>
-            Your onboarding answers: how long you have been investing, the sectors you follow, your typical holding
-            period, how you want positions handled, the panels you want on your desk, your preferred signal format,
-            and how you heard about Falcon. We also record a country code taken from your computer&apos;s language and
-            region settings.
+            Your profile photo, if you add one. It is kept in private storage that only your own sign-in can read, and
+            shown to you through a short-lived link.
           </LI>
           <LI>
-            Your profile photo, if you add one. It is stored only on your computer.
+            Your answers to the welcome questions after you first sign in: how long you have been investing, your main
+            goal, the approximate band your portfolio falls in, the sectors you follow, what you find hardest about
+            research, how often you miss big moves, how much time you spend on research, how you heard about Falcon
+            (with your own words if you chose &quot;other&quot;), whether you allowed browser notifications, whether
+            you chose to check Falcon each morning, and when you finished. Answers you gave in our earlier desktop
+            app&apos;s onboarding, if any, also stay stored with your account.
           </LI>
         </UL>
 
-        <H3>What you do in the app</H3>
+        <H3>What you do in the web app</H3>
         <UL>
           <LI>
-            <Term>Stored with your account:</Term> your paper (simulated) portfolio (cash, and for each position the
-            ticker, number of shares and cost) and its value history, which our engine records at most once a minute
-            while the US market is open and less often outside market hours, and only when the value has changed (or
-            once an hour to show it has not); the
-            company research you start, with its results; and a summary of any brokerage you link (see below).
+            <Term>Stored with your account:</Term> your portfolio list (the tickers of your holdings and the companies
+            you add, kept with your onboarding answers); the holdings you import and your paper portfolio (see below);
+            the history of your holdings, recorded each time they change so the Dashboard can draw your equity chart
+            (for each account its cash, and for each position its symbol, quantity and currency, with no account
+            names, institutions, account numbers or costs); your Falcon AI conversations (see Section 4); and a daily
+            count of your Falcon AI requests and their model cost, used for the daily usage limit.
           </LI>
           <LI>
-            <Term>Stored only on your computer:</Term> your watchlist, layout and preferences, recent searches, a copy
-            of your paper account, saved briefings, the list of holdings Falcon has researched or queued, your research
-            agents (their briefs, instructions, reports and the messages you exchange with them), calendar events you
-            add, notification settings, the state and settings of the app&apos;s market engines (including the tickers
-            they follow), and caches of public data such as SEC filings, relationship graphs and news.
+            <Term>Notifications:</Term> Falcon does not send notifications at the moment. The only notification data we
+            store is your answer when the welcome flow asks whether to allow browser notifications.
           </LI>
           <LI>
-            <Term>Sent to our engine service:</Term> when the app uses Falcon&apos;s hosted engine, it sends your paper
-            account (cash and positions with their market value) so risk readings can be calculated, and the tickers
-            you hold and watch so the engines follow them. Your paper account copy, risk readings and watchlist are
-            filed under your account identifier and are only returned to you. Followed tickers are kept in a shared list that is not
-            linked to your account.
+            <Term>Kept only in your browser:</Term> your workspaces (their names, open tabs, split view and panel
+            layout), appearance settings, saved strategies, calendar and graph filters, position cap, and other display
+            choices; the portfolios of workspaces other than Main; a copy of your portfolio list and of your Falcon AI
+            conversations, so they open quickly; the short notes you have asked Falcon AI to remember (sent with each
+            Falcon AI request, see Section 4); and a draft of feedback you have not sent yet (until you close the tab).
+          </LI>
+          <LI>
+            <Term>Used without your identity:</Term> to decide which companies&apos; news to fetch first, our news
+            service reads the tickers in all members&apos; portfolio lists as one combined list, not linked to any
+            account.
           </LI>
         </UL>
 
-        <H3>Brokerage connection (optional)</H3>
-        <P>
-          If you choose to link a brokerage, the connection is made through SnapTrade. You sign in to your brokerage on
-          SnapTrade&apos;s and your brokerage&apos;s pages; we never receive your brokerage username or password. We
-          request read-only access. We identify you to SnapTrade only by a Falcon account identifier, never by name
-          or email. In the desktop app, we receive and store a summary of each linked account (its name or number,
-          the institution and its balance) so it can be shown in the app; the desktop app does not retrieve
-          individual positions or transactions. To keep the link working, SnapTrade issues a user secret for your connection. It is stored
-          encrypted, with a key only our servers hold, in a restricted table in our database that only our servers can
-          read. In some configurations of the app it is also kept in a file in the app&apos;s data folder on your
-          computer, one per account, encrypted with your operating system&apos;s protection for your user account; where
-          the system offers no such protection, it is kept in memory only and never written to disk. It is never
-          included in data exports.
-        </P>
-
-        <H3>Holdings you import in the web and iPhone apps (optional)</H3>
+        <H3>Holdings you import (optional)</H3>
         <P>
           In the Falcon web app and iPhone app you can bring in your holdings with Bring your portfolio: a one-time,
           read-only broker connection through SnapTrade (we read your accounts once and then revoke the access, so
@@ -166,9 +162,28 @@ export const PRIVACY_SECTIONS: readonly LegalSectionDef[] = [
           market value and unrealised gain as imported, its currency, and the date. Your tickers are also kept as
           your portfolio list. Only you can read these rows with your own sign-in; our servers write them, and our
           admin tools do not read them. Prices shown with them are fetched live and are not stored with your
-          holdings. Clear portfolio in Settings deletes all of it, Clear paper portfolio deletes the paper account,
-          and deleting your account deletes everything. Amounts are kept in memory in the app, not in your
-          browser&apos;s storage.
+          holdings. Clear portfolio in Settings, Portfolio deletes your imported accounts and positions, your paper
+          account and your portfolio list; the history of your holdings described above is kept until you delete your
+          account. Amounts are kept in memory in the app, not in your browser&apos;s storage.
+        </P>
+        <P>
+          You sign in to your brokerage on SnapTrade&apos;s and your brokerage&apos;s pages; we never receive your
+          brokerage username or password. We request read-only access, and we do not give SnapTrade your name or email
+          address. If you linked a brokerage in our earlier desktop app, the encrypted connection secret from that link
+          is kept in a restricted table that only our servers can read, until you delete your account.
+        </P>
+
+        <H3>Feedback you send</H3>
+        <P>
+          The Send Feedback button in the web app sends us: the kind of feedback (bug, idea or other), your message,
+          and any images or videos you attach (up to 4 files, 4.5 MB together); the page you were on, your theme
+          (light or dark) and the app version; and your account identifier. Your email address is included only if you
+          tick &quot;You can contact me about this&quot;. Attachments are renamed before sending, so their original
+          file names are not passed on. JPEG and PNG images have their metadata (such as camera details and GPS
+          location) removed on our server; every JPEG and any photo over 1 MB or 2000 pixels is also redrawn in your
+          browser before sending, which drops it too. Metadata in other files, such as WebP or GIF images and videos, is passed on as it is. We do not
+          send your browser or device details with feedback. Feedback is posted to a private channel on Discord that
+          our team reads.
         </P>
 
         <H3>Content you send to AI features</H3>
@@ -185,20 +200,14 @@ export const PRIVACY_SECTIONS: readonly LegalSectionDef[] = [
             memory, to limit abusive request rates; it does not store them for that purpose.
           </LI>
           <LI>
-            <Term>Error reports:</Term> when a Falcon app reports an error to our website, or a request to
-            Falcon&apos;s research worker fails, the report sent to our team includes the ticker involved, a description
-            of the error and, so reports from the same account can be told apart, a pseudonymous code derived from your
-            account (or, where that is not available, your email address with everything before the @ hidden except the
-            first character). It does not include your name, your full email address, sign-in tokens, keys or IP
-            addresses. See Section 6.
-          </LI>
-          <LI>
-            <Term>Update checks:</Term> the desktop app asks GitHub, where our releases are published, whether a newer
-            version exists.
+            <Term>Logs:</Term> our hosting provider and servers keep technical logs of requests and errors. Our own
+            error log records which service failed and the error message, without your name, email address or IP
+            address. For Falcon AI, our logs record the model used, the number of tokens and the cost of each reply,
+            never the content of your messages.
           </LI>
           <LI>
-            <Term>No analytics:</Term> neither the website nor the app uses analytics, advertising, usage tracking or
-            crash-reporting tools.
+            <Term>No analytics:</Term> neither the website nor the web app uses analytics, advertising, usage tracking
+            or crash-reporting tools.
           </LI>
         </UL>
 
@@ -225,13 +234,13 @@ export const PRIVACY_SECTIONS: readonly LegalSectionDef[] = [
     body: (
       <>
         <UL>
-          <LI>From you, when you apply, sign up, set up your profile, or use the app.</LI>
+          <LI>From you, when you apply, sign up, set up your profile, use the app, or send us feedback.</LI>
           <LI>
-            From your brokerage, through SnapTrade, if you choose to link an account.
+            From your brokerage, through SnapTrade, if you choose to import holdings from it.
           </LI>
           <LI>
             Automatically, from your device, when the app or website communicates with our servers (for example your IP
-            address and error reports).
+            address and request logs).
           </LI>
           <LI>From people who refer you, if you apply for a role and name a referrer, or are named as one.</LI>
         </UL>
@@ -248,47 +257,49 @@ export const PRIVACY_SECTIONS: readonly LegalSectionDef[] = [
     body: (
       <>
         <P>
-          Falcon uses large language models provided by Anthropic (the Claude API). In the released desktop app,
-          requests are relayed through Falcon&apos;s research worker, which checks your session, removes your sign-in
-          token and IP address, and then forwards them. The model provider receives:
+          Falcon uses large language models provided by Anthropic (Claude models, through the Claude API). Our servers
+          send requests to Anthropic directly, with no gateway service in between. Anthropic acts as our processor
+          (service provider). The model provider receives:
         </P>
         <UL>
-          <LI>tickers, public SEC filing text and news headlines, to build relationship graphs, signals and reads;</LI>
           <LI>
-            for <Term>Falcon&apos;s read on news</Term>, the text of a news story you open that has no ready-made read;
-            you can switch this off in Settings, Privacy;
+            for <Term>Falcon AI</Term>, the chat in the web app: the latest messages of the conversation (up to 20),
+            any images you attach, the short notes you have asked it to remember, a short description of what you have
+            open in the app (such as the page or ticker), the tickers in your portfolio and, when your holdings are
+            stored, each holding&apos;s weight and gain against cost as whole percentages, read by our server, and
+            whether you have a paper portfolio; never dollar amounts, share or contract counts, cash or account
+            values. Falcon AI can also look up public market data, filings and news while it answers;
           </LI>
           <LI>
-            for <Term>your briefing</Term>, the tickers you hold the most of, sized only as large, medium or small,
-            and their percentage moves; never dollar amounts, share counts or cash balances;
+            to give a <Term>Falcon AI conversation its title</Term>, your first question and the first answer;
           </LI>
           <LI>
-            for <Term>Falcon AI</Term> in the web app, the tickers in your portfolio and, when your holdings are
-            stored, each holding&apos;s weight and gain against cost as whole percentages, read by our server; never
-            dollar amounts, share or contract counts, cash or account values; and whether you have a paper portfolio;
+            for the <Term>help chat</Term>, your questions (the latest 12 messages) and the page of the app you are
+            on;
           </LI>
           <LI>
-            for a <Term>portfolio screenshot</Term> you upload, the image, to read the positions and account figures
-            shown on it; the image is not stored;
+            for <Term>Strategy Lab</Term>, the strategy you describe, your answers to its follow-up questions and the
+            tickers in your portfolio list;
           </LI>
           <LI>
-            the <Term>questions you type into Insight chat</Term>, with the facts of the event you are asking about;
-            we do not store these conversations;
+            for a <Term>portfolio screenshot</Term> you upload, the image, to read the positions and account figures
+            shown on it; the image is not stored;
           </LI>
           <LI>
-            for <Term>research agents</Term>, each agent&apos;s brief and instructions and the messages you exchange
-            with it, together with the public market data it gathers;
+            for features that are the same for everyone (such as news labels and the Today brief), tickers, public
+            filing text and news; none of this is about you.
           </LI>
-          <LI>text you select in the app to have explained, with the surrounding context.</LI>
         </UL>
         <P>
-          Model requests may pass through a model gateway service before reaching the model:{" "}
-          <Fact k="modelGateway" />.
+          <Term>Falcon AI conversations are stored.</Term> Each conversation (its title, your messages, Falcon
+          AI&apos;s answers, the results of the tools it used, and small previews of images you attached) is saved
+          with your account, so you can return to it on any device, and a copy is kept in your browser. A conversation
+          stays until you delete it in Falcon AI or delete your account. The help chat and Strategy Lab conversations
+          are not stored on our servers.
         </P>
         <P>
-          We do not send your name, email address or profile instructions to the model provider. To give Falcon&apos;s
-          read on a story, the app itself downloads the article from the publisher&apos;s website. Please do not type
-          personal information about yourself or others into chat or agent prompts.
+          We do not send your name or email address to the model provider. Please do not type personal information
+          about yourself or others into chat prompts, notes or attachments.
         </P>
         <P>
           Anthropic processes this content to provide the service to us. Under Anthropic&apos;s commercial terms for
@@ -318,7 +329,7 @@ export const PRIVACY_SECTIONS: readonly LegalSectionDef[] = [
           rows={[
             [
               "Create and run your account, sign you in, keep you signed in, and provide the features you use",
-              "Account, profile, onboarding, in-app data, brokerage account summary",
+              "Account, profile, onboarding, in-app data, imported holdings, Falcon AI conversations and usage counts",
               "Performance of a contract (Art. 6(1)(b))",
             ],
             [
@@ -327,23 +338,23 @@ export const PRIVACY_SECTIONS: readonly LegalSectionDef[] = [
               "Steps at your request before entering a contract (Art. 6(1)(b)); legitimate interests in selecting early users (Art. 6(1)(f))",
             ],
             [
-              "Generate AI outputs you ask for (reads, briefings, chat answers, agent reports)",
+              "Generate AI outputs you ask for (Falcon AI answers and titles, help chat, Strategy Lab, reading a portfolio screenshot)",
               "Content listed in Section 4",
               "Performance of a contract (Art. 6(1)(b))",
             ],
             [
-              "Falcon's read on news for stories without a ready-made read",
-              "Text of the story you open",
-              "Performance of a contract; you can switch it off at any time",
+              "Import and show your holdings",
+              "Imported accounts, positions and their history",
+              "Performance of a contract, at your request (Art. 6(1)(b))",
             ],
             [
-              "Link and show your brokerage holdings",
-              "Brokerage account summary, SnapTrade user secret",
-              "Performance of a contract, at your request (Art. 6(1)(b))",
+              "Read and act on feedback you send, and reply to it when you allow us to contact you",
+              "Feedback content and attachments, page, theme, app version, account identifier; email address only if you allow contact",
+              "Legitimate interests in improving the Service (Art. 6(1)(f)); for contacting you, your consent, given by ticking the box (Art. 6(1)(a))",
             ],
             [
               "Diagnose and fix errors, keep the Service secure, prevent abuse and enforce our Terms",
-              "Error reports, IP addresses, account details",
+              "Logs, IP addresses, account details",
               "Legitimate interests in a working, secure service (Art. 6(1)(f))",
             ],
             [
@@ -386,7 +397,7 @@ export const PRIVACY_SECTIONS: readonly LegalSectionDef[] = [
             [
               "Supabase",
               "Authentication, database and file storage for accounts, applications and careers CVs",
-              "Account, application, profile, onboarding and in-app data stored with your account; brokerage account summary and SnapTrade user secret; job applications and CVs",
+              "Account, application, profile and profile photo, onboarding answers and portfolio list, imported holdings and their history, paper portfolio, Falcon AI conversations and usage counts, signed-in sessions; brokerage connection secrets from our earlier desktop app; job applications and CVs",
               "European Union (AWS eu-west-1, Ireland); Supabase, Inc. is based in the United States",
             ],
             [
@@ -396,18 +407,11 @@ export const PRIVACY_SECTIONS: readonly LegalSectionDef[] = [
               "United States",
             ],
             [
-              <Fact key="gw" k="modelGateway" />,
-              "Model gateway that forwards AI requests to the model, if one is used",
-              "The content described in Section 4",
-              <Fact key="gwl" k="modelGatewayLocation" />,
-            ],
-            [
-              "Railway",
-              "Hosting for Falcon's engine service and research worker",
-              "Requests relayed through them, including your session token, paper account, the tickers you hold and watch, and AI request content; IP address",
-              <Fact key="rw" k="railwayRegion" />,
+              "Netlify",
+              "Hosting for the website, the web app and its server functions",
+              "IP address and request data, and everything you send to or receive from the website and web app passes through it",
+              "United States and global edge network",
             ],
-            ["Netlify", "Website hosting", "IP address and request data; data you submit through website forms passes through it", "United States and global edge network"],
             [
               "Resend",
               "Sending emails about careers and internship applications",
@@ -416,28 +420,27 @@ export const PRIVACY_SECTIONS: readonly LegalSectionDef[] = [
             ],
             [
               "SnapTrade",
-              "Brokerage connection, only if you link one",
-              "A Falcon account identifier and the connection's user secret; account names, balances and institution flow from your brokerage through SnapTrade",
+              "One-time, read-only brokerage import, only if you use it",
+              "Account names, numbers, balances, positions and institution flow from your brokerage through SnapTrade to us. We do not give SnapTrade your name or email address",
               <Fact key="st" k="snaptradeLocation" />,
             ],
             [
               "Discord",
-              "Delivers error reports to a private channel our team reads",
-              "Ticker and error details with a pseudonymous account code or partly hidden email address (website and research worker reports)",
+              "Delivers the feedback you send to a private channel our team reads",
+              "The feedback described in Section 2: your message and attachments, page, theme, app version and account identifier, and your email address only if you allow us to contact you",
               "United States",
             ],
-            ["GitHub", "Hosts desktop app releases and answers update checks", "IP address and app version", "United States"],
             [
-              "Market data providers (Finnhub, Yahoo Finance, Nasdaq, SEC EDGAR)",
-              "News, quotes, symbols and filings",
-              "Ticker symbols and company identifiers; your IP address when the app contacts them directly (Yahoo Finance may also set its own cookies inside the app). Nothing else about you",
+              "GitHub",
+              "Hosts the desktop app files linked from our download page",
+              "IP address and browser details, when you download a file",
               "United States",
             ],
             [
-              "News publishers",
-              "The app downloads a story you open from the publisher's website to give Falcon's read on it",
-              "Your IP address and a standard browser identifier",
-              "Varies by publisher",
+              "OpenFreeMap",
+              "Base map tiles for maps shown in Falcon AI answers",
+              "IP address and browser details, when your browser loads a map",
+              "Varies",
             ],
             [
               "Image hosts used by the website (flagcdn.com, cdn.jim-nielsen.com)",
@@ -445,6 +448,18 @@ export const PRIVACY_SECTIONS: readonly LegalSectionDef[] = [
               "IP address and browser details, when your browser loads those images",
               "Global",
             ],
+            [
+              "Market and reference data providers: Finnhub, Databento, Yahoo Finance, Nasdaq, SEC EDGAR, Financial Modeling Prep (company logos), Wikidata, Wikimedia, IMF PortWatch and Open Waters AIS",
+              "Quotes, prices, options data, news, filings, calendars, company details and logos, shipping data",
+              "None. Our servers request this data by ticker, company, date or search term; your identity and IP address are not passed on",
+              "Mostly United States",
+            ],
+            [
+              "News publishers and DuckDuckGo's icon service",
+              "Our servers fetch news stories and publishers' site icons",
+              "None. Requests come from our servers, not your browser",
+              "Varies",
+            ],
           ]}
         />
         <P>We may also disclose personal data:</P>
@@ -491,40 +506,40 @@ export const PRIVACY_SECTIONS: readonly LegalSectionDef[] = [
           head={["Data", "How long"]}
           rows={[
             [
-              "Account, profile, onboarding, paper portfolio and its value history, research you started, brokerage account summary, and holdings you imported (accounts, balances and positions) with your paper portfolio in the web app",
-              "Until you delete your account; imported holdings until you clear them in Settings (resetting your paper account also clears its value history). Older value history is kept at reduced detail: one point per minute after a day, one per hour after 7 days, and one per day after 90 days",
+              "Account, profile and profile photo, onboarding answers and portfolio list, holdings you imported (accounts, balances and positions), your paper portfolio, and the history of your holdings",
+              "Until you delete your account. Clear portfolio in Settings removes imported holdings, the paper portfolio and the portfolio list sooner; the history of your holdings stays until you delete your account",
             ],
+            ["Falcon AI conversations", "Until you delete the conversation in Falcon AI, or delete your account"],
+            ["Falcon AI daily usage counts", "Until you delete your account"],
             [
-              "SnapTrade user secret, and your user at SnapTrade",
-              "Both are deleted with your account: we ask SnapTrade to delete your user there, with every brokerage connection under it, before your account is removed. If SnapTrade cannot be reached at that moment, we keep only your SnapTrade user identifier (not the secret) and retry automatically; if the retries run out, our team removes it by hand",
+              "Deleted accounts",
+              "When you ask us to delete your account, we remove it and everything stored with it within 30 days. If you linked a brokerage in our earlier desktop app, we also delete its stored connection secret and ask SnapTrade to delete your user there",
             ],
             [
               "Early-access applications",
               <>
-                Kept with your account. If you are not admitted, for <Fact k="applicantRetention" />, or earlier if you
-                ask us to delete it
+                Kept with your account. If you are not admitted, for <Fact k="applicantRetention" />, then deleted, or
+                earlier if you ask us at <Mail k="privacyEmail" />
               </>,
             ],
             [
               "Job and internship applications, including CVs",
               <>
-                <Fact k="applicantRetention" /> after the process ends, unless you agree to us keeping it longer for
-                future roles; if you join us, under our staff privacy notice
+                If you are not taken forward, kept for <Fact k="applicantRetention" /> after the process ends, then
+                deleted, or earlier if you ask us at <Mail k="privacyEmail" />, unless you agree to us keeping it longer
+                for future roles; if you join us, under our staff privacy notice
               </>,
             ],
-            ["Saved briefings on your computer", "14 days, then deleted automatically"],
-            ["Research agents on your computer", "Until you delete them; each agent keeps its latest 100 reports and 200 messages"],
-            ["Insight chat conversations", "Not stored; they last only while the panel is open"],
-            ["Cached news reads on your computer", "Up to 7 days"],
+            ["Feedback you send, in our team channel", "2 years"],
+            ["Our error log", "14 days, then deleted automatically"],
             [
-              "Paper account, watchlist and risk readings on our engine",
-              "The engine keeps the most recent paper account and watchlist it received from you, filed under your account identifier (not your name), until you send newer ones, and your risk readings for 180 days. All are deleted when you delete your account; if our engine cannot be reached at that moment, the deletion is retried automatically",
+              "Request and function logs kept by our hosting and database providers (Netlify, Supabase)",
+              "For the periods those services set; we do not extend them",
             ],
             [
-              "Other data on your computer",
-              "Until you delete it, clear it in Settings, Privacy, or uninstall the app and remove its data folder",
+              "Data kept in your browser",
+              "Until you clear it in the app (for example by deleting a Falcon AI conversation) or clear your browser's data for the site",
             ],
-            ["Error reports in our team channel", <Fact key="er" k="errorReportRetention" />],
             ["Rate-limiting data on the website", "In memory only, for at most one hour"],
             [
               "Data we must keep by law, or to establish or defend legal claims",
@@ -545,22 +560,19 @@ export const PRIVACY_SECTIONS: readonly LegalSectionDef[] = [
     body: (
       <>
         <UL>
-          <LI>Data is encrypted in transit between the app, the website and our servers (HTTPS).</LI>
-          <LI>
-            Keys for our AI and data providers are kept on our servers or in the app&apos;s background process, never
-            in the part of the app that displays web content.
-          </LI>
+          <LI>Data is encrypted in transit between your browser, the web app, the website and our servers (HTTPS).</LI>
+          <LI>Keys for our AI and data providers are kept on our servers and are never sent to your browser.</LI>
           <LI>
             Database tables holding personal data are protected by row-level security, so each account can reach only
-            its own rows; the most sensitive tables (such as SnapTrade user secrets and job applications) can be read
-            only by our servers.
+            its own rows; the most sensitive tables (such as brokerage connection secrets, Falcon AI usage counts and job
+            applications) can be read only by our servers.
           </LI>
           <LI>Access to the admin tools is limited to authorised team members.</LI>
           <LI>Passwords are stored by our authentication provider as one-way hashes.</LI>
         </UL>
         <P>
-          No system is perfectly secure. Data kept on your computer is protected by your computer&apos;s own security, so
-          please keep your device and operating system account secure. If we become aware of a breach that affects your
+          No system is perfectly secure. Data kept in your browser is protected by your device&apos;s own security, so
+          please keep your device and browser secure. If we become aware of a breach that affects your
           personal data, we will notify you and the authorities where the law requires.
         </P>
       </>
@@ -585,24 +597,24 @@ export const PRIVACY_SECTIONS: readonly LegalSectionDef[] = [
         <H3>How to use them</H3>
         <UL>
           <LI>
-            <Term>Export:</Term> in the desktop app, Settings, Privacy, Export data saves one JSON file with your
-            account record, the data stored with your account, your saved briefings, portfolio files, agents (with
-            their reports, activity and chats) and calendar events on that computer, your profile photo and the app&apos;s stored preferences. Only the signed-in account&apos;s files
-            are included. Your sign-in session and SnapTrade user secret are left out.
+            <Term>Export:</Term> the web app has no export button yet. Email <Mail k="privacyEmail" /> and we will send
+            you a copy of the data stored with your account in a machine-readable format.
+          </LI>
+          <LI>
+            <Term>Delete:</Term> the web app has no delete-account button yet. Email <Mail k="privacyEmail" /> from the
+            address on your account and we will delete your account and everything stored with it within 30 days, and
+            sign you out on every device. Copies kept in your browser go when you clear your browser&apos;s data for
+            the site. Feedback already sent to our team channel is kept as described in Section 8 unless you ask us to
+            remove it.
           </LI>
           <LI>
-            <Term>Delete:</Term> in the desktop app, Settings, Account, delete your account. This deletes your sign-in
-            account and the data stored with it, your user at SnapTrade with its brokerage connections, your paper
-            account copy, watchlist and risk readings on our engine, and, on the computer you delete from, that account&apos;s
-            agents, calendar events, saved briefings, profile photo, brokerage link key and the app&apos;s stored data
-            for it; then it signs you out on every device. If a step cannot be finished at that moment (for example,
-            SnapTrade cannot be reached), the app tells you which one, and Falcon retries it automatically. It does not
-            remove error reports already sent to our team, shared caches of public data and device settings on your
-            computer, or Falcon files on other computers you used (remove the app&apos;s data folder there). Saved
-            briefings and recent searches can also be cleared in Settings, Privacy.
+            <Term>Delete parts yourself:</Term> Clear portfolio in Settings, Portfolio removes your imported holdings,
+            paper portfolio and portfolio list; you can delete any Falcon AI conversation; and Log out of all devices
+            in Settings, Account ends every signed-in session.
           </LI>
           <LI>
-            <Term>Correct:</Term> edit your name, profile and instructions in Settings.
+            <Term>Correct:</Term> edit your name, what Falcon should call you, your work and your profile photo in
+            Settings, Account.
           </LI>
           <LI>
             <Term>Anything else</Term>, or if you cannot use the app (for example, you applied but were not admitted):
@@ -638,19 +650,22 @@ export const PRIVACY_SECTIONS: readonly LegalSectionDef[] = [
         <UL>
           <LI>Identifiers (name, email address, phone number, account identifier, IP address);</LI>
           <LI>
-            Customer records and financial information (trading capital band from applications; brokerage account
-            names and balances if you link a brokerage; your paper portfolio);
+            Customer records and financial information (trading capital band from applications and portfolio size band
+            from onboarding; brokerage accounts, balances and positions if you import holdings; your paper portfolio);
           </LI>
-          <LI>Internet or network activity (requests to our servers, error reports);</LI>
+          <LI>Internet or network activity (requests to our servers, logs, signed-in sessions);</LI>
           <LI>Professional or employment information (for job applicants);</LI>
-          <LI>Approximate location (a country code from your computer&apos;s settings).</LI>
+          <LI>
+            Approximate location (the country code of your phone number, and a country code from your computer&apos;s
+            settings if you used our earlier desktop app).
+          </LI>
         </UL>
         <P>We do not draw inferences from your personal information to create a profile about you.</P>
         <P>
           <Term>We do not sell or share personal information</Term>, as those terms are defined in the CCPA, and have not
           done so in the past 12 months. We do not knowingly sell or share the personal information of consumers under
-          16. Some information we hold may be sensitive personal information (account log-in details, and the SnapTrade
-          user secret that keeps a brokerage link working); we use it only to provide the Service and as otherwise
+          16. Some information we hold may be sensitive personal information (account log-in details, and brokerage
+          connection secrets from our earlier desktop app); we use it only to provide the Service and as otherwise
           permitted by the CCPA, so a right to limit its use does not apply. You have the rights to know, delete,
           correct and not be discriminated against, which you can exercise as described in Section 10.
         </P>
@@ -702,7 +717,8 @@ export const PRIVACY_SECTIONS: readonly LegalSectionDef[] = [
         </P>
         <UL>
           <LI>
-            when you sign in on the website, your browser&apos;s local storage keeps your session so you stay signed in;
+            when you sign in on the website or the web app, your browser&apos;s local storage keeps your session so you
+            stay signed in;
           </LI>
           <LI>
             after you join the waitlist, local storage remembers that you did, the email address you used and your
@@ -711,12 +727,17 @@ export const PRIVACY_SECTIONS: readonly LegalSectionDef[] = [
             you sign out;
           </LI>
           <LI>session storage remembers a plan you picked on the membership pages until you close the tab;</LI>
+          <LI>
+            during a brokerage import, a secure cookie on app.getfalcon.co holds the one-time import ticket for up to 15
+            minutes;
+          </LI>
           <LI>members of our team who use the admin tools receive a secure, short-lived session cookie.</LI>
         </UL>
         <P>
-          The desktop app stores your preferences, layout, watchlist, paper account and recent searches in its own
-          storage on your computer. You can see what it holds, and turn off remembering recent searches, in Settings,
-          Privacy.
+          The web app also keeps your workspaces, layout, appearance and the other settings listed in Section 2 in
+          your browser&apos;s local storage, with copies of your portfolio list and Falcon AI conversations, and keeps
+          an unsent feedback draft in session storage until you close the tab. You can remove them by clearing your
+          browser&apos;s data for the site.
         </P>
       </>
     ),
diff --git a/apps/web/app/privacy/page.tsx b/apps/web/app/privacy/page.tsx
index f671b00..b808008 100644
--- a/apps/web/app/privacy/page.tsx
+++ b/apps/web/app/privacy/page.tsx
@@ -5,7 +5,7 @@ import { PRIVACY_INTRO, PRIVACY_SECTIONS } from "./content";
 export const metadata: Metadata = {
   title: "Privacy Policy",
   description:
-    "What personal data Falcon collects through its desktop application, website and early-access programme, why, who receives it, and your rights.",
+    "What personal data Falcon collects through its web app, website and early-access programme, why, who receives it, and your rights.",
 };
 
 export default function PrivacyPage() {
diff --git a/apps/web/app/terms/content.tsx b/apps/web/app/terms/content.tsx
index 89d04db..70bfeb4 100644
--- a/apps/web/app/terms/content.tsx
+++ b/apps/web/app/terms/content.tsx
@@ -1,8 +1,8 @@
 import { A, Conspicuous, Fact, H3, LI, Mail, P, Term, UL, type LegalSectionDef } from "../components/legal/primitives";
 
 /**
- * The Terms of Service. Section ids are anchors other surfaces link to (the
- * desktop app's "Usage policy" row opens #acceptable-use); never rename one.
+ * The Terms of Service. Section ids are anchors other surfaces link to (for
+ * example #acceptable-use, the usage policy); never rename one.
  *
  * Facts about the operator (name, address, governing law, contacts) come from
  * lib/legal-config and show as highlighted placeholders until filled in.
@@ -12,9 +12,9 @@ export const TERMS_INTRO = (
   <>
     <P>
       These Terms of Service (the &quot;Terms&quot;) are an agreement between you and <Fact k="entityName" />{" "}
-      (&quot;Falcon&quot;, &quot;we&quot;, &quot;us&quot; or &quot;our&quot;). They govern your use of the Falcon desktop
-      application, the website at getfalcon.co, our waitlist and early-access programme, and the related services we
-      run to power them (together, the &quot;Service&quot;).
+      (&quot;Falcon&quot;, &quot;we&quot;, &quot;us&quot; or &quot;our&quot;). They govern your use of the Falcon web app at
+      app.getfalcon.co, the website at getfalcon.co, our waitlist and early-access programme, and the related services
+      we run to power them (together, the &quot;Service&quot;).
     </P>
     <P>
       Please read Sections 5 to 9 with care. Falcon is a research tool. It does not give investment advice, it is not a
@@ -31,8 +31,8 @@ export const TERMS_SECTIONS: readonly LegalSectionDef[] = [
     body: (
       <>
         <P>
-          By creating an account, joining the waitlist, applying for early access, downloading or using the desktop
-          application, or otherwise using the Service, you agree to these Terms and to our{" "}
+          By creating an account, joining the waitlist, applying for early access, using the web app, or otherwise using
+          the Service, you agree to these Terms and to our{" "}
           <A href="/privacy">Privacy Policy</A>, which explains how we handle personal data. If you do not agree, do
           not use the Service.
         </P>
@@ -86,9 +86,11 @@ export const TERMS_SECTIONS: readonly LegalSectionDef[] = [
         <P>
           Falcon is a research and information tool for people who do their own work on publicly traded companies.
           Among other things, it reads public SEC filings to map relationships between companies, follows market
-          news, traces how a news event may relate to other companies through those relationships, produces written
-          summaries and briefings, lets you set up automated research agents, and offers a simulated (paper)
-          portfolio and an optional read-only view of a linked brokerage account.
+          news, traces how a news event may relate to other companies through those relationships, shows earnings
+          dates and estimates of earnings moves, produces written summaries and briefings, and offers Falcon AI, a
+          research chat that can look up market data and test strategies. It also offers a simulated (paper)
+          portfolio, a one-time, read-only import of your brokerage holdings, and an order ticket on stock pages that
+          cannot place orders (see Section 10).
         </P>
         <P>
           Features change often during early access. We may add, change or remove any part of the Service, and some
@@ -171,7 +173,7 @@ export const TERMS_SECTIONS: readonly LegalSectionDef[] = [
       <>
         <P>
           The Service shows or relies on information and services from third parties, including market data and news
-          providers (such as Finnhub, Yahoo Finance and Nasdaq), the U.S. Securities and Exchange Commission&apos;s
+          providers (such as Finnhub, Databento, Yahoo Finance and Nasdaq), the U.S. Securities and Exchange Commission&apos;s
           EDGAR system, AI model providers, and the brokerage-connection provider described in Section 10. Third-party
           content belongs to its owners and is provided to you for your personal, non-commercial use within the
           Service only.
@@ -193,8 +195,8 @@ export const TERMS_SECTIONS: readonly LegalSectionDef[] = [
         <P>
           Many parts of the Service are produced automatically, including by large language models provided by
           Anthropic (Claude). This includes, for example, relationship extraction from filings, the short read Falcon
-          gives on a news story, signal explanations, briefings, Insight chat answers, and the reports written by
-          research agents you set up.
+          gives on a news story, signal explanations, the Today brief, Falcon AI answers, help chat answers and
+          Strategy Lab results.
         </P>
         <UL>
           <LI>
@@ -209,6 +211,10 @@ export const TERMS_SECTIONS: readonly LegalSectionDef[] = [
           <LI>
             Similar inputs can produce different outputs, and other users may receive similar or identical outputs.
           </LI>
+          <LI>
+            Earnings move forecasts are statistical estimates of how large a stock&apos;s move may be around an
+            earnings report, not of its direction, and they can be wrong.
+          </LI>
           <LI>
             You are responsible for how you use automated content, including verifying it independently, and you must
             not present it to others as personalised advice or as professional analysis by Falcon.
@@ -238,17 +244,26 @@ export const TERMS_SECTIONS: readonly LegalSectionDef[] = [
     body: (
       <>
         <P>
-          You can choose to link a brokerage account through SnapTrade, a third-party connection provider. The link
-          is set up in your browser on SnapTrade&apos;s and your brokerage&apos;s own pages; Falcon never sees or
-          stores your brokerage username or password. Falcon requests a <Term>read-only</Term> connection, used to
-          show your linked accounts and their balances in the app. Falcon does not place, change or cancel orders, or
-          move money or securities, through a linked account.
+          You can choose to import your holdings from a brokerage account through SnapTrade, a third-party connection
+          provider. The connection is set up in your browser on SnapTrade&apos;s and your brokerage&apos;s own pages;
+          Falcon never sees or stores your brokerage username or password. Falcon requests a{" "}
+          <Term>read-only</Term> connection, reads your accounts, balances and positions once, and then revokes its
+          access, so nothing stays linked. Falcon does not place, change or cancel orders, or move money or
+          securities, through a brokerage connection.
+        </P>
+        <P>
+          Brokerage connections are currently read-only. If we add trading features, additional terms will apply.
+        </P>
+        <P>
+          Stock pages show an order ticket (the Trade button) so you can see how an order would be set up. It cannot
+          place orders: its Place Order button is disabled, nothing you enter is sent to a broker, and Falcon executes
+          no trades.
         </P>
         <P>
           Your use of SnapTrade is subject to SnapTrade&apos;s own terms and privacy policy, and your relationship
           with your brokerage is governed by your agreement with it. Holdings data may be delayed or incomplete, and a
-          connection may stop working if SnapTrade or your brokerage changes or ends access. You can remove a
-          connection at any time in the app or with your brokerage. The way brokerage data is handled is described in
+          connection may stop working if SnapTrade or your brokerage changes or ends access. You can remove imported
+          holdings at any time with Clear portfolio in Settings. The way brokerage data is handled is described in
           our <A href="/privacy#categories">Privacy Policy</A>.
         </P>
       </>
@@ -260,9 +275,9 @@ export const TERMS_SECTIONS: readonly LegalSectionDef[] = [
     body: (
       <>
         <P>
-          &quot;Your Content&quot; means what you put into the Service: for example your profile details and
-          instructions, watchlists, paper portfolio entries, research requests, agent configurations, calendar
-          events, questions you ask in Insight chat, and messages to agents. You keep any rights you have in Your
+          &quot;Your Content&quot; means what you put into the Service: for example your profile details, your
+          portfolio list and the holdings you import, your paper portfolio, your Falcon AI conversations, attachments
+          and the notes you ask it to remember, the strategies you describe, and feedback you send. You keep any rights you have in Your
           Content.
         </P>
         <P>
@@ -278,7 +293,7 @@ export const TERMS_SECTIONS: readonly LegalSectionDef[] = [
           people&apos;s personal data into the Service.
         </P>
         <P>
-          Outputs generated for you (such as briefings and agent reports) are provided for your own use under these
+          Outputs generated for you (such as Falcon AI answers and strategy results) are provided for your own use under these
           Terms. To the extent we have rights in them, you may use them for your own personal research, subject to
           Section 12 and to the rights of third-party data providers in any data they contain.
         </P>
@@ -292,7 +307,7 @@ export const TERMS_SECTIONS: readonly LegalSectionDef[] = [
       <>
         <P>
           This section is Falcon&apos;s usage policy. It applies to everything you do with the Service, including the
-          desktop application, its automated agents, and its AI features. You agree not to, and not to help anyone
+          web app, Falcon AI and its tools, and the other AI features. You agree not to, and not to help anyone
           else to:
         </P>
         <H3>Markets and the law</H3>
@@ -328,16 +343,16 @@ export const TERMS_SECTIONS: readonly LegalSectionDef[] = [
         <H3>Security and integrity</H3>
         <UL>
           <LI>
-            copy, modify, decompile, disassemble or reverse engineer the application or our services, except to the
+            copy, modify, decompile, disassemble or reverse engineer the web app or our services, except to the
             extent the law expressly allows despite this restriction;
           </LI>
           <LI>
             bypass or attempt to bypass authentication, access controls, usage limits, rate limits or plan
-            restrictions, or attempt to extract service keys or credentials from the application or our servers;
+            restrictions, or attempt to extract service keys or credentials from the web app or our servers;
           </LI>
           <LI>
-            call our engine, research worker or other back-end services other than through the official application,
-            or send them traffic designed to overload or disrupt them;
+            call our APIs or other back-end services other than through the official web app or apps, or send them
+            traffic designed to overload or disrupt them;
           </LI>
           <LI>
             probe, scan or test the vulnerability of the Service without our written permission (if you believe you
@@ -387,18 +402,19 @@ export const TERMS_SECTIONS: readonly LegalSectionDef[] = [
   },
   {
     id: "software-licence",
-    title: "Desktop application licence and updates",
+    title: "Web app licence and updates",
     body: (
       <>
         <P>
           Subject to these Terms, we grant you a personal, limited, non-exclusive, non-transferable, revocable licence
-          to install and use the Falcon desktop application on devices you own or control, solely to access the
-          Service for your own use.
+          to access and use the Falcon web app through a supported web browser, solely to use the Service for your own
+          use.
         </P>
         <P>
-          The application checks for updates and may download and install them. Some updates may be required to keep
-          using the Service. The application includes open-source components that are licensed under their own
-          terms, which govern those components.
+          The web app runs on our servers and is updated there, so you always use the current version; you do not
+          need to install updates. We may change it at any time, and some features may need a current browser. The
+          web app includes open-source components that are licensed under their own terms, which govern those
+          components.
         </P>
       </>
     ),
@@ -423,8 +439,8 @@ export const TERMS_SECTIONS: readonly LegalSectionDef[] = [
     body: (
       <>
         <P>
-          Plans, tiers and any prices we describe are set out on getfalcon.co and may change. At present, no payments
-          are taken inside the desktop application.
+          Falcon is free during early access. Plans, tiers and any prices we describe are set out on getfalcon.co and
+          may change. At present, no payments are taken anywhere in the Service.
         </P>
         <P>
           If we offer paid plans, the price, billing period, renewal, cancellation and refund terms, and any taxes
@@ -442,8 +458,8 @@ export const TERMS_SECTIONS: readonly LegalSectionDef[] = [
     body: (
       <>
         <P>
-          You can stop using the Service at any time, and you can delete your account from the desktop application
-          (Settings, Account). Deleting your account removes the data described in our{" "}
+          You can stop using the Service at any time, and you can ask us to delete your account by emailing{" "}
+          <Mail k="contactEmail" />. Deleting your account removes the data described in our{" "}
           <A href="/privacy#retention">Privacy Policy</A>.
         </P>
         <P>
diff --git a/apps/web/app/terms/page.tsx b/apps/web/app/terms/page.tsx
index ff06fe9..6c16cf9 100644
--- a/apps/web/app/terms/page.tsx
+++ b/apps/web/app/terms/page.tsx
@@ -5,7 +5,7 @@ import { TERMS_INTRO, TERMS_SECTIONS } from "./content";
 export const metadata: Metadata = {
   title: "Terms of Service",
   description:
-    "The terms that govern Falcon's desktop application, website and early-access programme, including its usage policy.",
+    "The terms that govern Falcon's web app, website and early-access programme, including its usage policy.",
 };
 
 export default function TermsPage() {
diff --git a/apps/web/lib/legal-config.ts b/apps/web/lib/legal-config.ts
index 372e775..153286f 100644
--- a/apps/web/lib/legal-config.ts
+++ b/apps/web/lib/legal-config.ts
@@ -37,9 +37,9 @@ export const LEGAL_CONFIG = {
   venue: "[TODO: courts or arbitral seat for disputes]",
 
   /** General and legal contact. */
-  contactEmail: "[TODO: legal contact email, e.g. legal@getfalcon.co]",
+  contactEmail: "hello@getfalcon.co",
   /** Privacy requests (access, deletion, objections). */
-  privacyEmail: "[TODO: privacy contact email, e.g. privacy@getfalcon.co]",
+  privacyEmail: "hello@getfalcon.co",
   /** Data protection officer, if one is appointed; "none appointed" otherwise. */
   dpo: "[TODO: data protection officer contact, or state that none is appointed]",
   /** Representative in the EU (GDPR Art. 27), needed if the entity is outside the EU and serves EU users. */
@@ -51,24 +51,10 @@ export const LEGAL_CONFIG = {
 
   /**
    * How long applications from people who are not admitted, and careers
-   * applications with their CVs, are kept. The code has no automatic purge
-   * today, so this is a policy decision to make (and then implement).
+   * applications with their CVs, are kept (then deleted, or earlier on
+   * request). The code has no automatic purge today: deletion is manual.
    */
-  applicantRetention: "[TODO: retention period for applications not taken forward, e.g. 12 months]",
-
-  /** How long error reports posted to the team's Discord channel are kept. Nothing deletes them today. */
-  errorReportRetention: "[TODO: retention period for error reports in the team Discord channel, e.g. 90 days]",
-
-  /**
-   * The research worker forwards model requests to its own ANTHROPIC_BASE_URL,
-   * which the repo does not pin (commit 051c1c5 mentions a gateway, "Moodly").
-   * Name the gateway, or say requests go straight to Anthropic.
-   */
-  modelGateway: "[TODO: name the model gateway the research worker forwards to, or state that requests go directly to Anthropic]",
-  modelGatewayLocation: "[TODO: model gateway location]",
-
-  /** Region of the Railway services (engine.getfalcon.co, worker.getfalcon.co). */
-  railwayRegion: "[TODO: Railway region for the engine and research worker]",
+  applicantRetention: "up to 12 months",
 
   /** Where SnapTrade processes data (check SnapTrade's own privacy policy). */
   snaptradeLocation: "[TODO: SnapTrade processing location, from SnapTrade's privacy policy]",
@@ -76,7 +62,7 @@ export const LEGAL_CONFIG = {
   /** The date each document takes effect, written out, e.g. "1 November 2026". */
   effectiveDate: "[TODO: effective date]",
   /** The date the text was last changed. Kept apart from the effective date on purpose. */
-  lastUpdated: "15 October 2026",
+  lastUpdated: "December 12, 2026",
 
   /**
    * Flip to true only once qualified counsel has reviewed both documents and
diff --git a/apps/web/lib/log-identity.test.ts b/apps/web/lib/log-identity.test.ts
deleted file mode 100644
index d9c176a..0000000
--- a/apps/web/lib/log-identity.test.ts
+++ /dev/null
@@ -1,92 +0,0 @@
-// Run: node --import tsx --test apps/web/lib/log-identity.test.ts
-import assert from "node:assert/strict";
-import { test } from "node:test";
-import {
-  hashedUserId,
-  logIdentity,
-  maskEmail,
-  scrubLogText,
-  scrubLogUrl,
-} from "./log-identity";
-
-test("maskEmail keeps the first character and the domain", () => {
-  assert.equal(maskEmail("kuzey@yahoo.com"), "k***@yahoo.com");
-  assert.equal(maskEmail("  Jane.Doe@Example.CO.uk "), "J***@example.co.uk");
-  assert.equal(maskEmail("a@b.io"), "a***@b.io");
-});
-
-test("maskEmail rejects things that are not addresses", () => {
-  assert.equal(maskEmail(null), null);
-  assert.equal(maskEmail(""), null);
-  assert.equal(maskEmail("(mobile, signed out)"), null);
-  assert.equal(maskEmail("@yahoo.com"), null);
-  assert.equal(maskEmail("kuzey@"), null);
-  assert.equal(maskEmail("kuzey@localhost"), null);
-});
-
-test("hashedUserId is stable per salt and never the raw id", () => {
-  const id = "3f1c2a9e-5b6d-4e7f-8a90-123456789abc";
-  const a = hashedUserId(id, "salt-one");
-  assert.match(a ?? "", /^u_[0-9a-f]{12}$/);
-  assert.equal(hashedUserId(id, "salt-one"), a);
-  assert.notEqual(hashedUserId(id, "salt-two"), a);
-  assert.notEqual(hashedUserId("another-user", "salt-one"), a);
-  assert.ok(!(a ?? "").includes(id.slice(0, 8)));
-});
-
-test("hashedUserId needs both an id and a salt", () => {
-  assert.equal(hashedUserId("user-1", null), null);
-  assert.equal(hashedUserId("user-1", "  "), null);
-  assert.equal(hashedUserId(null, "salt"), null);
-});
-
-test("logIdentity prefers the salted tag, then the masked email", () => {
-  const withSalt = logIdentity({ userId: "user-1", email: "kuzey@yahoo.com" }, "salt");
-  assert.match(withSalt, /^u_[0-9a-f]{12}$/);
-  assert.equal(logIdentity({ userId: "user-1", email: "kuzey@yahoo.com" }, null), "k***@yahoo.com");
-  assert.equal(logIdentity({ email: "kuzey@yahoo.com" }, "salt"), "k***@yahoo.com");
-  assert.equal(logIdentity({}, "salt"), "(unknown)");
-});
-
-test("scrubLogText removes tokens, keys, IPs and full emails", () => {
-  const jwt = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTYifQ.c2lnbmF0dXJlLXZhbHVl";
-  const out = scrubLogText(
-    [
-      "Bearer abc.def.ghi failed",
-      `token ${jwt}`,
-      "key sk-proj-AbCdEf123456",
-      "GET /x?access_token=secret123&ticker=NVDA",
-      "from 203.0.113.42 and 2001:db8::8a2e:370:7334",
-      "user kuzey@yahoo.com",
-      "hook https://discord.com/api/webhooks/1/abc",
-    ].join("\n"),
-  );
-  assert.ok(!out.includes("abc.def.ghi"));
-  assert.ok(!out.includes(jwt));
-  assert.ok(!out.includes("sk-proj"));
-  assert.ok(!out.includes("secret123"));
-  assert.ok(out.includes("ticker=NVDA"));
-  assert.ok(!out.includes("203.0.113.42"));
-  assert.ok(!out.includes("2001:db8"));
-  assert.ok(!out.includes("kuzey@yahoo.com"));
-  assert.ok(out.includes("k***@yahoo.com"));
-  assert.ok(out.includes("[webhook]"));
-  assert.ok(!out.includes("\n"));
-});
-
-test("scrubLogText leaves ordinary error text alone", () => {
-  const text = "FAL-NET-01 worker timed out at 12:30:45 for NVDA after 3 retries";
-  assert.equal(scrubLogText(text), text);
-  assert.equal(scrubLogText(null), "");
-});
-
-test("scrubLogUrl drops query, fragment, credentials and IP hosts", () => {
-  assert.equal(
-    scrubLogUrl("https://worker.getfalcon.co/step1/jobs?token=abc#x"),
-    "https://worker.getfalcon.co/step1/jobs",
-  );
-  assert.equal(scrubLogUrl("https://user:pw@engine.getfalcon.co/run"), "https://engine.getfalcon.co/run");
-  assert.equal(scrubLogUrl("http://192.168.1.20:8787/health"), "http://[ip]:8787/health");
-  assert.equal(scrubLogUrl("not a url"), null);
-  assert.equal(scrubLogUrl(null), null);
-});
diff --git a/apps/web/lib/log-identity.ts b/apps/web/lib/log-identity.ts
deleted file mode 100644
index a7dce40..0000000
--- a/apps/web/lib/log-identity.ts
+++ /dev/null
@@ -1,114 +0,0 @@
-import { createHmac } from "node:crypto";
-
-/**
- * Pure helpers that keep personal data out of the Discord error log.
- *
- * Duplicated on purpose in the research worker (apps/research-worker), which
- * posts to the same channel: the website does not depend on @meridian/research
- * and the worker does not depend on the website, so there is no shared package
- * both already import. Keep the two copies in step: same salt env var
- * (ERROR_LOG_ID_SALT), same output shapes, so one person's reports read the
- * same from either side.
- *
- * Nothing here reads the environment or the network; callers pass the salt.
- */
-
-const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
-const IPV4_RE = /\b(?:\d{1,3}\.){3}\d{1,3}\b/g;
-// IPv6: all eight groups, or a compressed form with "::". Requiring one of
-// the two keeps clock times like 12:30:45 out of it.
-const IPV6_RE = new RegExp(
-  "(?<![0-9a-z:])(?:" +
-    "(?:[0-9a-f]{1,4}:){7}[0-9a-f]{1,4}" +
-    "|(?:[0-9a-f]{1,4}:){1,6}:[0-9a-f]{1,4}(?::[0-9a-f]{1,4}){0,5}" +
-    "|::[0-9a-f]{1,4}(?::[0-9a-f]{1,4}){0,6}" +
-    "|(?:[0-9a-f]{1,4}:){1,7}:" +
-    ")(?![0-9a-z:])",
-  "gi",
-);
-const JWT_RE = /\beyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\b/g;
-const SECRET_PARAM_RE =
-  /\b(access_token|refresh_token|id_token|token|apikey|api_key|key|secret|password|signature)=([^&\s"']+)/gi;
-
-/**
- * `kuzey@yahoo.com` -> `k***@yahoo.com`. The domain stays (it says which
- * provider, not who); the local part keeps only its first character.
- * Returns null for anything that is not an email address.
- */
-export function maskEmail(value: string | null | undefined): string | null {
-  const email = value?.trim() ?? "";
-  const at = email.lastIndexOf("@");
-  if (at <= 0 || at === email.length - 1) return null;
-  const local = email.slice(0, at);
-  const domain = email.slice(at + 1).toLowerCase();
-  if (!domain.includes(".") || /\s/.test(email)) return null;
-  return `${local[0]}***@${domain}`;
-}
-
-/**
- * Stable pseudonym for a user id: the same person always gets the same tag,
- * and the tag cannot be turned back into the id without the server-side salt.
- * Returns null without a salt (an unsalted hash of a UUID is guessable from
- * the user table) or without an id.
- */
-export function hashedUserId(
-  userId: string | null | undefined,
-  salt: string | null | undefined,
-): string | null {
-  const id = userId?.trim();
-  const key = salt?.trim();
-  if (!id || !key) return null;
-  return `u_${createHmac("sha256", key).update(id).digest("hex").slice(0, 12)}`;
-}
-
-/**
- * Who a report is about, as it may appear in the log: the salted id tag when
- * possible, otherwise the masked email, otherwise "(unknown)". Never a name,
- * never a full email.
- */
-export function logIdentity(
-  input: { userId?: string | null; email?: string | null },
-  salt: string | null | undefined,
-): string {
-  return hashedUserId(input.userId, salt) ?? maskEmail(input.email) ?? "(unknown)";
-}
-
-/**
- * Free text forwarded into the log (error messages, URLs): drops bearer
- * tokens, JWTs, API keys, secret query parameters, webhook URLs and IP
- * addresses, masks any email address, and folds it onto one line.
- */
-export function scrubLogText(text: string | null | undefined): string {
-  if (!text) return "";
-  return text
-    .replace(/https:\/\/discord(?:app)?\.com\/api\/webhooks\/\S+/gi, "[webhook]")
-    .replace(/Bearer\s+\S+/gi, "Bearer [redacted]")
-    .replace(JWT_RE, "[token]")
-    .replace(/\bsk-[A-Za-z0-9_-]+/g, "[redacted]")
-    .replace(SECRET_PARAM_RE, (_m, name: string) => `${name}=[redacted]`)
-    .replace(EMAIL_RE, (email) => maskEmail(email) ?? "[email]")
-    .replace(IPV6_RE, "[ip]")
-    .replace(IPV4_RE, "[ip]")
-    .replace(/\s*\n+\s*/g, " ")
-    .trim();
-}
-
-/**
- * An API URL for the log: origin and path only, no query or fragment (where
- * tokens travel), then scrubbed (a bare IP host becomes [ip]). Null when it
- * does not parse.
- */
-export function scrubLogUrl(value: string | null | undefined): string | null {
-  const raw = value?.trim();
-  if (!raw) return null;
-  try {
-    const url = new URL(raw);
-    if (url.username || url.password) {
-      url.username = "";
-      url.password = "";
-    }
-    return scrubLogText(`${url.origin}${url.pathname}`).slice(0, 180) || null;
-  } catch {
-    return null;
-  }
-}
diff --git a/apps/web/lib/rate-limit.ts b/apps/web/lib/rate-limit.ts
index d119fdf..2570edf 100644
--- a/apps/web/lib/rate-limit.ts
+++ b/apps/web/lib/rate-limit.ts
@@ -3,7 +3,7 @@ import { NextResponse } from "next/server";
 /**
  * Best-effort in-memory rate limiter for unauthenticated API routes.
  *
- * These routes (waitlist, ensure-email, falcon-error, admin session) take no auth
+ * These routes (waitlist, ensure-email, admin session) take no auth
  * and several page through every Supabase user on each call, so without a limit
  * a single client can hammer a sign-in or amplify a cheap request into an
  * expensive one. The state is per server instance — on a serverless
```
