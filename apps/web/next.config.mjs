const dev = process.env.NODE_ENV === "development";

/**
 * What the site's pages may load and where they may send something: only this site itself. Next.js writes scripts and
 * styles into its pages, so those are allowed; scripts from elsewhere are not. The development server needs a little more.
 */
const CONTENT = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${dev ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  `connect-src 'self'${dev ? " ws:" : ""}`,
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  // Written into the build, for app/version: GitHub sets it for deploy-web.yml.
  env: { FALCON_VERSION: process.env.GITHUB_SHA ?? "development" },
  // No page uses next/image: without this its address would still work on pictures, and it has known holes in version 14.
  images: { unoptimized: true },
  // The forms send a few words. The same limit as in middleware.ts.
  // cssChunking: the styles keep the order of app/app/styles.ts.
  // staleTimes: for so many seconds the browser opens a page again without asking the server (app/app/saved-now.ts).
  experimental: { serverActions: { bodySizeLimit: 20_000 }, staleTimes: { dynamic: 30, static: 30 }, cssChunking: "strict" },
  // For both hosts. Netlify itself adds Strict-Transport-Security.
  headers: async () => [
    {
      // The picture route has a stricter policy of its own.
      source: "/((?!app/data/testers/screenshot|data/testers/screenshot).*)",
      headers: [{ key: "Content-Security-Policy", value: CONTENT }],
    },
    {
      source: "/(.*)",
      headers: [
        { key: "X-Frame-Options", value: "DENY" },
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
        { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=(), usb=()" },
      ],
    },
  ],
};

export default nextConfig;
