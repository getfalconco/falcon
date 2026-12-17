/** Console logging for the orb, quiet in production builds. */
const dev = process.env.NODE_ENV !== "production";

export const logger = {
  warn: (...args: unknown[]) => {
    if (dev) console.warn(...args);
  },
  error: (...args: unknown[]) => {
    if (dev) console.error(...args);
  },
};
