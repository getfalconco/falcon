type Page = Pick<Document, "hidden" | "addEventListener" | "removeEventListener">;

/** Calls `check` every so often while the tab is visible. One that was hidden for longer checks as soon as it is seen again. Returns what stops it. */
export function poll(check: () => void, every: number, page: Page): () => void {
  let last = Date.now();
  let timer: ReturnType<typeof setTimeout>;
  const wait = () => {
    clearTimeout(timer);
    if (page.hidden) return;
    timer = setTimeout(
      () => {
        last = Date.now();
        check();
        wait();
      },
      Math.max(0, last + every - Date.now()),
    );
  };
  wait();
  page.addEventListener("visibilitychange", wait);
  return () => {
    clearTimeout(timer);
    page.removeEventListener("visibilitychange", wait);
  };
}
