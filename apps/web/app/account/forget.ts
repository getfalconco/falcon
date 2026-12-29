/**
 * After an account was deleted: takes away everything this browser kept for the app, but not what another account on it
 * has not saved yet. Those entries begin with DRAFT and the account's id.
 */
const DRAFT = "falcon.unsaved.";

export function forgetBrowser(storage: Pick<Storage, "key" | "length" | "removeItem">, userId: string) {
  const keys = Array.from({ length: storage.length }, (_, i) => storage.key(i)!);
  for (const key of keys) if (!key.startsWith(DRAFT) || key.startsWith(`${DRAFT}${userId}.`)) storage.removeItem(key);
}
