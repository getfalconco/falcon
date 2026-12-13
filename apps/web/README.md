# Falcon website

Marketing site, sign-up and sign-in, the app (`/app`) and the admin for
**Falcon**, a market research desk for individual investors.

## Stack

- [Next.js 14](https://nextjs.org/) (App Router) + TypeScript
- [Tailwind CSS](https://tailwindcss.com/)
- [Framer Motion](https://www.framer.com/motion/) for subtle animation
- [lucide-react](https://lucide.dev/) icons
- `Inter` via `next/font`

## Getting started

```bash
npm install
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

## Things to wire up

- **Product screenshot** — drop `meridian-preview.png` into [`public/`](public).
  The path is the `PREVIEW_SRC` constant at the top of
  [`app/components/MacbookMockup.tsx`](app/components/MacbookMockup.tsx). A faux
  dashboard placeholder renders until the file exists.

## Structure

```
app/
  layout.tsx            Root layout, Inter font, metadata
  page.tsx              Assembles all sections
  globals.css           Tailwind layers + base theme
  components/
    Navbar.tsx           Transparent -> blurred on scroll
    Hero.tsx             Badge, headline, Get started button
    MacbookMockup.tsx    CSS MacBook frame + glow + parallax
    HowItWorks.tsx       3 feature cards
    Footer.tsx           Wordmark, socials, copyright
    Wordmark.tsx         Brand mark
    Reveal.tsx           Scroll reveal wrapper
```
