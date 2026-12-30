import "server-only";
import { cache, type ReactNode } from "react";
import { requireUser, serverClient } from "@/lib/auth/server";
import { report } from "@/lib/report";
import { tradesOf } from "../my-portfolio";
import { countTogether } from "../workflows/together-count";
import { Trades } from "./Chart";
import Everything from "./Everything";
import { loadMore, type CompanyData, type Later, type Shown } from "./load";
import { Empty, YoursView } from "./parts";
import { Expensive } from "./questions";
import { sectorsNow } from "./sectors";
import { valuationOf } from "./valuation";
import { tradesIn, yoursOf } from "./yours";

type Reach = CompanyData["reach"];
/** Only for those who may see prices: the page asks for it for nobody else. The first look at a new set of data waits some seconds for the sectors. */
export async function LaterExpensive({ pack, place, f, reach }: Later & { reach: Reach }) {
  const sectors = await sectorsNow(pack).catch(async (e) => (await report("Company page, sectors", e), null));
  return <Expensive valuation={valuationOf(pack, place, f, sectors)} reach={reach} />;
}
/** The same while the sectors are counted. */
export const ExpensiveNow = ({ pack, place, f, reach }: Later & { reach: Reach }) => <Expensive valuation={valuationOf(pack, place, f, null)} reach={reach} />;

/** The reader's own workflows and trades by hand, counted. Whose they are comes from the session alone. Null when they could not be. */
const counted = cache(async (pack: Later["pack"]) => {
  try {
    const user = await requireUser();
    const times = (await tradesOf(serverClient(), user)).timesIn(pack);
    return { times, together: times.length > 0 ? await countTogether(user.id, times, pack) : { placed: [] } };
  } catch (e) {
    await report("Company page, own workflows", e);
    return null;
  }
});

/** Puts the reader's own trades into the chart. Only for those who may see prices. */
export async function LaterTrades({ pack, place }: Pick<Later, "pack" | "place">) {
  const own = await counted(pack);
  const all = own ? tradesIn(own.times, pack, own.together, place) : [];
  return all.length > 0 && <Trades all={all} />;
}

export async function LaterYours({ pack, place, prices }: Pick<Later, "pack" | "place"> & { prices: boolean }) {
  const own = await counted(pack);
  return own ? <YoursView yours={yoursOf(own.times, pack, own.together, place, prices)} /> : <Empty>Could not count your workflows</Empty>;
}

type Asked = Parameters<typeof loadMore>[0];
/** What stands behind "All events and figures". */
export async function LaterEverything({ data, shown, yours, ...asked }: Omit<Asked, "page"> & { data: CompanyData; shown: Shown; yours?: ReactNode }) {
  return <Everything data={data} more={await loadMore({ ...asked, page: shown.page })} shown={shown} yours={yours} />;
}
