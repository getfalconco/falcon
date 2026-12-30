/**
 * Who may see what is worked out from prices: the licence of our prices is for internal use. This is the one place that
 * decides it, for every page. What it refuses is not in what the server sends, and the page does not say that it is missing.
 *
 * FALCON_PRICE_VIEWS: "testers" for everybody who is let in (access.ts), and only once Databento has allowed that in
 * writing. Anything else, also a misspelled value, is "owner".
 *
 * Trades by hand (app/app/decisions) are inside of it, all of them: whoever chooses the stock could work out its price from
 * the result. For everybody else there is no button, page, menu item or route, and rows from before are kept and not counted.
 *
 * Two pages are outside of this by an earlier decision: Portfolio and Workflows. What they tell everybody of their own
 * virtual trades stays as it is, whatever this says. All of it is counted up in docs/tasks/databento-list.md.
 */
import { isLetIn } from "./access";
import { isOwner } from "./owner";

type Env = Readonly<Record<string, string | undefined>>;
type User = { id: string; email: string; verified: boolean };

const isFor = (setting: string | undefined, user: User, env: Env) => (setting?.trim().toLowerCase() === "testers" ? isLetIn(user, env) : isOwner(user, env));

export const maySeePrices = (user: User, env: Env): boolean => isFor(env.FALCON_PRICE_VIEWS, user, env);

/** The Falcon Forecast (app/app/forecast). FALCON_FORECAST_VIEWS has the same two values, and because it is worked out from prices nobody sees it who may not see those. */
export const maySeeForecast = (user: User, env: Env): boolean => maySeePrices(user, env) && isFor(env.FALCON_FORECAST_VIEWS, user, env);
