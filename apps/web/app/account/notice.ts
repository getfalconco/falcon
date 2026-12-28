import type { Problem } from "@/lib/auth/messages";

/** What /auth/confirm may put in an address. Any other text is ignored. */
export const readNotice = (notice: unknown): Problem | null => (notice === "expired" || notice === "unavailable" ? notice : null);
