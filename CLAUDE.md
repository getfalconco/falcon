# Falcon website and iPhone app

This repo holds the Falcon website (getfalcon.co) and a fresh iPhone app. The
old desktop app, mobile app, research engine, workers and their data were
removed on 2026-11-08 for a fresh start; they remain in git history before
that date.

## Layout (pnpm + Turborepo)

```
apps/web                  Next.js 14 marketing + auth/waitlist + admin site (Netlify)
apps/mobile               iPhone app: Expo SDK 58 + expo-router + TypeScript (dev build, no Expo Go)
packages/ui               Shared React components + design tokens
packages/tailwind-config  Shared Tailwind preset
emails/supabase           Supabase auth email templates
```

## Commands

```bash
pnpm install
pnpm dev:web     # http://localhost:3000
                 # admin: http://admin.localhost:3000 (or localhost:3000/admin); needs ADMIN_EMAILS + ADMIN_SESSION_SECRET
pnpm build:web
pnpm dev:mobile  # iPhone app in the browser, http://localhost:8081
pnpm mobile <script>   # any apps/mobile script, e.g. pnpm mobile lint
pnpm lint
pnpm --filter web news:sweep  # fill news_items from Finnhub locally (50 calls/min, Ctrl+C stops)
```

## Mobile testing

- Windows: the app runs in the browser via react-native-web (`pnpm dev:mobile`,
  launch config "mobile-web"). On web only it renders inside an iPhone-sized
  frame (393 x 852, simulated safe areas, `src/components/PhoneFrame.web.tsx`).
  Expo Go is not used.
- iPhone: built and installed from a Mac with Xcode (`npx expo prebuild -p ios`,
  then Run in Xcode, or `npx expo run:ios --device`). Steps in `apps/mobile/README.md`.
- pnpm stays on isolated installs (Expo SDK 54+ supports them; Metro config is
  Expo's default, which handles the monorepo). `.pnpmfile.cjs` drops
  @react-three/fiber's optional react-native/expo peers so apps/web never
  resolves the mobile React Native stack.

## Deploy

GitHub Actions `.github/workflows/deploy-web.yml` builds on Linux and publishes
to Netlify on pushes to main that touch the site. Never deploy from a Windows
build (the Netlify Next.js handler breaks); `scripts/netlify-windows/` is the
manual fallback.

News: the Netlify scheduled function `apps/web/netlify/functions/news-sweep.mts`
fetches Finnhub company news into Supabase `news_items` every minute: one
burst of ~40 calls (8 in flight, 25/s; at most 50 per run), split into tiers
by `apps/web/lib/news/schedule.ts`: 16 hot symbols (members' watchlist
tickers, earnings yesterday to tomorrow, IPOs of the last 30 days, the
busiest names; capped at 96 so each comes up every ~6 min), 14 warm ones (the
rest of the S&P 500 plus overflow, ~40 min lap), Finnhub's general/merger
feeds every third minute (stored only when the headline names a company,
`lib/news/market.ts`), and the rest for the alphabetical tail walk over all
~5,500 symbols (a pass every ~9.5 h). `NEWS_SWEEP_HOT`, `_WARM`,
`_MARKET_EVERY`, `_HOT_MINUTES` change the split; `news:sweep -- --dry-run`
measures it read-only beside production (6 calls, no lease, no writes). The
same invocation polls SEC EDGAR into `news_filings` on even minutes (under 7
req/s); a run takes ~3 s. Netlify bills function wall
time (1024 MB, 10 credits per GB-hour; Personal plan has 1000 credits/month
and cannot lower memory), so never pace calls with sleeps inside a function
run. A local `news:sweep` takes the shared lease, so the Netlify runs skip
while it runs; never raise both rates past Finnhub's 60 calls/min.
`NEWS_SWEEP_DISABLED=1` / `FILINGS_SWEEP_DISABLED=1` in Netlify pause them.

## Conventions

- Secrets stay in `apps/web/.env.local` and Netlify env; never commit them.
- Line endings: repo is LF; CRLF warnings on Windows are harmless.
- On `git push`/`pull`, a Discord webhook posts one Turkish line (`.githooks`, `.env.discord`).
