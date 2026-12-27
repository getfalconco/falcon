import type { Metadata } from "next";
import { interLatin, interLatinExt, libreBaskerville } from "./fonts";
import { GeistMono } from "geist/font/mono";
import "./globals.css";
import { SEO } from "@/lib/marketing-copy";

export const metadata: Metadata = {
  // Browser tabs get the bare name; the full line still goes to search and
  // social cards below.
  title: "Falcon",
  description: SEO.description,
  // The dark wing in a light browser, the white one in a dark browser.
  icons: {
    icon: [16, 32, 48, 192].flatMap((n) => [
      { url: `/brand/wing-dark-${n}.png`, type: "image/png", sizes: `${n}x${n}`, media: "(prefers-color-scheme: light)" },
      { url: `/brand/wing-white-${n}.png`, type: "image/png", sizes: `${n}x${n}`, media: "(prefers-color-scheme: dark)" },
    ]),
    apple: { url: "/brand/wing-apple-180.png", type: "image/png", sizes: "180x180" },
  },
  openGraph: {
    title: SEO.title,
    description: SEO.openGraphDescription,
    type: "website",
    images: [{ url: "/opengraph-image", width: 1200, height: 630 }],
  },
  twitter: {
    card: "summary_large_image",
    title: SEO.title,
    description: SEO.openGraphDescription,
    images: ["/opengraph-image"],
  },
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html
      lang="en"
      className={`${interLatin.variable} ${interLatinExt.variable} ${libreBaskerville.variable} ${GeistMono.variable}`}>
      <body className="min-h-screen bg-[#fdfdfd] font-sans text-[#111111] antialiased">
        {children}
      </body>
    </html>
  );
}
