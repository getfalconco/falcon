"use client";

import { useState } from "react";
import { Loader2 } from "lucide-react";
import { createClient } from "@supabase/supabase-js";
import GetStartedButton from "../../components/GetStartedButton";

const inputClass =
  "w-full rounded-lg border border-black/10 bg-transparent px-4 py-3 text-sm text-[#1d1b1b] outline-none transition placeholder:text-[#9a9a9a] focus:border-black/30";

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
const SUPABASE_ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "";

/**
 * Admin sign-in, in the member login's design (app/components/LoginForm.tsx):
 * the Falcon account's email and password are checked by Supabase, then
 * POST /api/admin/session checks the email against ADMIN_EMAILS and sets the
 * admin cookie. The Supabase session is never stored in the browser: the
 * cookie (httpOnly, 12 hours) is the admin session.
 */
export function AdminLoginForm({ home }: { home: string }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const canContinue = email.trim().length > 0 && password.length > 0;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!canContinue || loading) return;
    setError(null);
    if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
      setError("Supabase is not configured.");
      return;
    }
    setLoading(true);
    try {
      const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
        auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
      });
      const { data, error: signInError } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
      const accessToken = data.session?.access_token;
      if (signInError || !accessToken) {
        setError("Invalid email or password.");
        return;
      }
      const res = await fetch("/api/admin/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ accessToken }),
      });
      // The admin cookie is the session from here on; the Supabase one is not kept.
      await supabase.auth.signOut({ scope: "local" }).catch(() => undefined);
      if (!res.ok) {
        const payload = (await res.json().catch(() => ({}))) as { error?: string };
        setError(payload.error ?? "Could not sign in. Try again.");
        return;
      }
      window.location.assign(home);
    } catch {
      setError("Could not sign in. Try again.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex flex-1 flex-col items-center justify-center px-8">
        <div className="w-full max-w-[420px]">
          <header className="text-center">
            <h1 className="font-serif text-[2rem] font-normal leading-[1.25] tracking-[0.01em] text-[#1d1b1b]">
              Falcon
              <br />
              Admin
            </h1>
            <p className="mt-3 text-sm text-[#767676]">Sign in with an admin account.</p>
          </header>

          <form className="mt-8 space-y-3" onSubmit={handleSubmit}>
            <input
              id="email"
              name="email"
              type="email"
              autoComplete="email"
              placeholder="Enter email address"
              aria-label="Email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className={inputClass}
            />
            <input
              id="password"
              name="password"
              type="password"
              autoComplete="current-password"
              placeholder="Enter password"
              aria-label="Password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className={inputClass}
            />

            {error ? (
              <p role="alert" className="text-center text-xs text-red-600">
                {error}
              </p>
            ) : null}

            <GetStartedButton
              type="submit"
              disabled={!canContinue || loading}
              className="h-11 w-full pl-4 pr-3.5"
              label={
                <>
                  {loading ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null}
                  Continue
                </>
              }
            />
          </form>
        </div>
      </div>
    </div>
  );
}
