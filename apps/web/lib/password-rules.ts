/**
 * The password rules for a new account on the login screen, shown as a live
 * checklist under the password field. Existing accounts sign in with any
 * password: theirs may predate these rules.
 *
 * Every password that passes here also passes the looser server rule in
 * lib/waitlist-apply.ts (6+ characters, upper, lower, digit) and Supabase's
 * own policy, so neither refuses a password the checklist accepts.
 */

export type PasswordRule = { id: string; label: string; test: (password: string) => boolean };

export const SIGNUP_PASSWORD_RULES: readonly PasswordRule[] = [
  {
    id: "length",
    label: "At least 12 characters and 1 number",
    test: (p) => p.length >= 12 && /[0-9]/.test(p),
  },
  {
    id: "case",
    label: "At least 1 lowercase and 1 uppercase character",
    test: (p) => /[a-z]/.test(p) && /[A-Z]/.test(p),
  },
];

/** Supabase (bcrypt) refuses longer passwords. */
export const PASSWORD_MAX = 72;

export function meetsSignupPasswordRules(password: string): boolean {
  return password.length <= PASSWORD_MAX && SIGNUP_PASSWORD_RULES.every((r) => r.test(password));
}
