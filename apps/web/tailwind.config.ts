import type { Config } from "tailwindcss";
import preset from "@meridian/tailwind-config";

const config: Config = {
  presets: [preset],
  // The web app (app/app, app/account) has its own CSS modules: its words must not add classes to the site's CSS.
  content: ["./app/**/*.{js,ts,jsx,tsx,mdx}", "!./app/app/**", "!./app/account/**"],
  plugins: [],
};

export default config;
