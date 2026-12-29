export const list = (value: string | undefined) => (value ?? "").split(/[\s,;]+/).filter(Boolean);

/**
 * Whether an account is the owner's. ADMIN_USER_IDS decides when it is set. Without it a confirmed address from
 * ADMIN_EMAILS does: anyone can type an address, only its owner can confirm it. With neither set nobody is the owner.
 */
export function isOwner(user: { id: string; email: string; verified: boolean }, env: Readonly<Record<string, string | undefined>>): boolean {
  const ids = list(env.ADMIN_USER_IDS);
  if (ids.length > 0) return ids.includes(user.id);
  return user.verified && list(env.ADMIN_EMAILS?.toLowerCase()).includes(user.email.toLowerCase());
}
