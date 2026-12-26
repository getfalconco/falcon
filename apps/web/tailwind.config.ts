import type { Config } from "tailwindcss";
import preset from "@meridian/tailwind-config";

const config: Config = {
  presets: [preset],
  content: ["./app/**/*.{js,ts,jsx,tsx,mdx}"],
  plugins: [],
};

export default config;
