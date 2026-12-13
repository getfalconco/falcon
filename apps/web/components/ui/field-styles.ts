/**
 * The workspace sidebar's Search field (app/app/_components/StockSearch.tsx),
 * as class strings so other inputs can look the same: the login screen's
 * email field uses them too. Sidebar.tsx re-exports FIELD_SURFACE and
 * ICON_STROKE for the workspace.
 */

export const ICON_STROKE = 2;

/** Radius, hairline border, background, soft shadow (also the Today composer and the order panel). */
export const FIELD_SURFACE = "rounded-lg border border-line/[0.08] bg-surface shadow-[0_1px_2px_rgba(0,0,0,0.03)]";

/** The field's box: icon on the left, the input filling the rest. */
export const SEARCH_FIELD = `flex h-8 w-full shrink-0 cursor-text items-center gap-2.5 ${FIELD_SURFACE} px-[11px] text-fs-14 transition-colors hover:border-line/[0.14] has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-line/20`;

/** The 16px icon at the left; draw it with strokeWidth={ICON_STROKE}. */
export const SEARCH_FIELD_ICON = "shrink-0 text-quiet";

/** The input inside the box. */
export const SEARCH_FIELD_INPUT = "h-full min-w-0 flex-1 bg-transparent text-fore outline-none placeholder:text-faint";
