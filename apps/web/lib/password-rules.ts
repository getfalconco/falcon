/**
 * The password rule for a new account on the sign-up screen, shown under the
 * password field with a check that turns green once it is met. Existing
 * accounts sign in with any password: theirs may predate this rule.
 *
 * Length is the only rule: no upper case, lower case or digit is required.
 * Supabase's own password policy (a dashboard setting) must allow that too,
 * or it refuses passwords this rule accepts.
 */

export type PasswordRule = { id: string; label: string; test: (password: string) => boolean };

export const PASSWORD_MIN = 12;

export const SIGNUP_PASSWORD_RULES: readonly PasswordRule[] = [
  {
    id: "length",
    label: `At least ${PASSWORD_MIN} characters`,
    test: (p) => p.length >= PASSWORD_MIN,
  },
];

/** Supabase (bcrypt) refuses longer passwords. */
export const PASSWORD_MAX = 72;

export function meetsSignupPasswordRules(password: string): boolean {
  return password.length <= PASSWORD_MAX && SIGNUP_PASSWORD_RULES.every((r) => r.test(password));
}
