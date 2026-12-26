# Falcon website and data collectors

This repo holds the Falcon website (getfalcon.co) and the data collectors. The
member app, mobile app, admin, sign-in, Analyst Office, research engine and
every scheduled job were removed in December 2026 for a fresh start; they
remain in git history (last commit with all of them: 46e72c8). A desktop app
comes next and is not started.

## Layout (pnpm + Turborepo)

```
apps/web                  Next.js 14 site: home, research, waitlist (Netlify). No database, no API routes
packages/collectors       @falcon/collectors: data collectors and news analysis, functions + CLI, no storage
packages/tailwind-config  The site's Tailwind preset
research                  Finished studies; scripts there may import code that is only in git history
scripts                   Git hooks, Discord notes, netlify-windows fallback
```

The site and the collectors never import each other, and the collectors import
nothing outside their folder.

## Commands

```bash
pnpm install
pnpm dev:web     # http://localhost:3000
pnpm build:web
pnpm typecheck
pnpm lint
pnpm test        # collectors (no network, no keys) and the site's middleware
pnpm -s collect --help
pnpm -s collect news --symbols AAPL --env-file apps/web/.env.local > news.ndjson
```

## Collectors

- Read `packages/collectors/README.md` first.
- Nothing is stored: no database, disk cache or state file. Rows and the next
  cursor are returned; earlier output goes back in as an argument.
- `src/sources/<name>` imports only itself and `src/shared`; `src/analysis`
  imports only itself and `src/shared`. `test/imports.test.ts` enforces it.
- `options` and `prices` (Databento), `classify` and `process` (Anthropic) cost
  money: a dry run by default, spending only with `--max-usd`. No memory of
  earlier runs, so the same data can be bought twice.
- Finnhub allows 60 calls a minute and SEC 10 requests a second, over
  everything that shares the key or address. Keep the pacing in the code.

## Deploy

GitHub Actions `.github/workflows/deploy-web.yml` builds on Linux and publishes
to Netlify on pushes to main that touch the site. Never deploy from a Windows
build (the Netlify Next.js handler breaks); `scripts/netlify-windows/` is the
manual fallback. Nothing else runs on a schedule.

`apps/web/middleware.ts` sends app.getfalcon.co and the old app and sign-in
paths to the home page and answers 404 on admin.getfalcon.co. `public/sw.js`
removes the old app's service worker; keep both.

## Conventions

- Secrets stay in `apps/web/.env.local` and Netlify env; never commit them.
- UI copy: English, no em dashes, no emojis.
- Line endings: repo is LF; CRLF warnings on Windows are harmless.
- On `git push`/`pull`, a Discord webhook posts one Turkish line (`.githooks`, `.env.discord`).
