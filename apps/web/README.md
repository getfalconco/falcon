# Falcon website

Next.js 14 (App Router), TypeScript, Tailwind CSS and Framer Motion. The
marketing pages are static. The web app needs an account (Supabase Auth, email
and password) and keeps their workflows, from which it counts their portfolio.

```bash
pnpm install
pnpm dev:web                  # http://localhost:3000, the web app at http://app.localhost:3000
pnpm --filter web test        # which address each host answers
```

```
app/
  page.tsx              Home (components/)
  app/                  The web app, served at app.getfalcon.co/
  account/              Its sign-in pages: /sign-in, /sign-up, /forgot-password; /auth/confirm and /auth/sign-out
  research/             Research list and the Kestrel, Lanner and Saker pages
  terms/, privacy/      The legal pages; their version is in lib/terms.ts
  waitlist/             Join the waitlist (the form does not send or store anything yet)
lib/                    Hosts, page titles and descriptions
lib/auth/               The session: checked in middleware.ts, in app/app/layout.tsx and by every load of a user's data
middleware.ts           Which host serves what, and redirects for the old addresses
components/hero-story/  The home page's scroll story: an invented company (example.ts), drawn in frames.ts, never from market data
```
