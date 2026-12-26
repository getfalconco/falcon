# Falcon website

Next.js 14 (App Router), TypeScript, Tailwind CSS and Framer Motion. Static
pages; no database and no API routes.

```bash
pnpm install
pnpm dev:web                  # http://localhost:3000
pnpm --filter web test        # which address each host answers
```

```
app/
  page.tsx              Home (components/)
  research/             Research list and the Kestrel, Lanner and Saker pages
  waitlist/             Join the waitlist (the form does not send or store anything yet)
lib/                    Hosts, page titles and descriptions
middleware.ts           Redirects for the old app's and admin's addresses
public/hero/story.json  The home page chart's data, generated once; its generator is in git history
```
