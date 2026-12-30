# Falcon

The Falcon website (getfalcon.co), the web app (app.getfalcon.co) and Falcon's
data collectors. Managed with
[pnpm workspaces](https://pnpm.io/workspaces) and [Turborepo](https://turbo.build/).

**Unfinished work (30 December 2026):** the new stock page and the Falcon Forecast. What is done, what is missing and how to go on is in [handoff/README.md](handoff/README.md).

## Structure

```
apps/
  web/                 Home, research and waitlist pages, and the web app (Next.js 14)
packages/
  collectors/          Data collectors and news analysis (@falcon/collectors): functions and a CLI, no storage
  tailwind-config/     The site's Tailwind preset (@meridian/tailwind-config)
research/              Finished studies: reports, data and the scripts that made them
scripts/               Git hooks, Discord notes, the Windows deploy fallback
```

The website and the collectors do not import each other.

## Getting started

```bash
pnpm install
pnpm dev:web                                       # the site, http://localhost:3000
pnpm build:web                                     # its production build
pnpm typecheck && pnpm lint && pnpm test
pnpm -s collect --help                             # the collectors (packages/collectors/README.md)
pnpm -s collect filings --limit 5
```

## Deploy

Pushes to `main` that touch the site build it on Linux in GitHub Actions
(`.github/workflows/deploy-web.yml`) and publish it to Netlify. Don't deploy
from a Windows build; `scripts/netlify-windows/` is the fallback only.

## Discord git notes

On `git push` / `git pull`, Discord gets one Turkish line: `<sha> · <kişi> push/pull etti (<branch>) · <özet>`. Webhook is in `.env.discord`. Hooks auto-enable via `pnpm install`.
