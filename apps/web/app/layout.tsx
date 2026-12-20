import type { Metadata } from "next";
import { interLatin, interLatinExt, playfair, playfairLatinExt, libreBaskerville, carlito, carlitoLatinExt } from "./fonts";
import { GeistMono } from "geist/font/mono";
import "./globals.css";
import { SEO } from "@/lib/marketing-copy";
import AppHostPwa from "./components/AppHostPwa";

export const metadata: Metadata = {
  // Browser tabs get the bare name; the full line still goes to search and
  // social cards below.
  title: "Falcon",
  description: SEO.description,
  icons: {
    icon: "/brand/logo-black-glass.png",
    shortcut: "/brand/logo-black-glass.png",
    apple: "/brand/logo-black-glass.png",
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
      // /app sets its theme on <html> before hydration (app/app/layout.tsx).
      suppressHydrationWarning
      className={`${interLatin.variable} ${interLatinExt.variable} ${playfair.variable} ${playfairLatinExt.variable} ${libreBaskerville.variable} ${carlito.variable} ${carlitoLatinExt.variable} ${GeistMono.variable}`}>
      <body className="min-h-screen bg-[#fdfdfd] font-sans text-[#111111] antialiased">
        {children}
        <AppHostPwa />
      </body>
    </html>
  );
}
