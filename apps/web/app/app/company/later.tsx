import "server-only";
import { requireUser, serverClient } from "@/lib/auth/server";
import { report } from "@/lib/report";
import { tradesOf } from "../my-portfolio";
import { countTogether } from "../workflows/together-count";
import type { Later } from "./load";
import { Empty, ValuationTable, YoursView } from "./parts";
import { sectorsNow } from "./sectors";
import { valuationOf } from "./valuation";
import { yoursOf } from "./yours";

/** Only for those who may see prices: the page asks for it for nobody else. The first look at a new set of data waits some seconds for the sectors. */
export async function LaterValuation({ pack, place, f, newer }: Later) {
  const sectors = await sectorsNow(pack).catch(async (e) => (await report("Company page, sectors", e), null));
  return <ValuationTable valuation={valuationOf(pack, place, f, sectors)} newer={newer} />;
}

/** The reader's own workflows and trades by hand, and this company. Whose they are comes from the session alone. */
export async function LaterYours({ pack, place, prices }: Pick<Later, "pack" | "place"> & { prices: boolean }) {
  const yours = await (async () => {
    const user = await requireUser();
    const times = (await tradesOf(serverClient(), user)).timesIn(pack);
    return yoursOf(times, pack, times.length > 0 ? await countTogether(user.id, times, pack) : { placed: [] }, place, prices);
  })().catch(async (e) => (await report("Company page, own workflows", e), null));
  return yours ? <YoursView yours={yours} /> : <Empty>Could not count your workflows right now. Reload the page in a moment.</Empty>;
}
