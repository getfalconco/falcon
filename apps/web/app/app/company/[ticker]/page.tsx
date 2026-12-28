import type { Metadata } from "next";
import { GeistSans } from "geist/font/sans";
import { isOwner } from "@/lib/auth/owner";
import { requireUser } from "@/lib/auth/server";
import { read as readAny } from "@/lib/falcon/db";
import Frame from "../../Frame";
import Rail from "../../Rail";
import TopBar from "../../TopBar";
import app from "../../app.module.css";
import data from "../../data/data.module.css";
import { guarded } from "../../data/read";
import { myHeldSymbols } from "../../events/my-held";
import shared from "../../portfolio.module.css";
import { packNow } from "../../workflows/pack-files";
import Company from "../Company";
import { loadCompany, readShown, tickerIn } from "../load";

/** What one company filed, served at app.getfalcon.co/company/AAPL (middleware.ts). Read only. */
export const metadata: Metadata = {
  title: "Falcon",
  robots: { index: false, follow: false },
};

/** Asks who it is before every question, not only once for the page. */
const read = guarded(requireUser, readAny);

/** The code only, where there is one: a message can carry the database's address or the values that were asked for. */
const failed = (what: string) => (error: Error & { code?: string }) => {
  console.error(`company page, ${what}:`, error.code ?? error.message);
  return null;
};

function Notice({ heading, title, text }: { heading: string; title: string; text: string }) {
  return (
    <>
      <div className={shared.head}>
        <h1>{heading}</h1>
      </div>
      <div className={shared.body}>
        <div className={data.notice}>
          <h2>{title}</h2>
          <p>{text}</p>
        </div>
      </div>
    </>
  );
}

type Props = { params: { ticker: string }; searchParams: Parameters<typeof readShown>[0] };

async function Content({ params, searchParams }: Props) {
  const owner = isOwner(await requireUser(), process.env);
  const ticker = tickerIn(params.ticker);
  const shown = readShown(searchParams);
  const [found, held] = await Promise.all([
    ticker === null ? null : loadCompany({ ticker, page: shown.page, owner, query: read, pack: packNow, failed }).catch((e) => (failed("company")(e), "failed" as const)),
    ticker === null ? null : myHeldSymbols(read).catch(failed("open positions")),
  ]);
  if (found === "failed") return <Notice heading="Company" title="Could not read the database" text="Nothing was changed. Reload the page in a moment." />;
  if (ticker === null) return <Notice heading="Company" title="This is not a ticker" text="Search for a ticker or a name at the top." />;
  if (!found) return <Notice heading="Company" title={`No company with the ticker ${ticker.toUpperCase()}`} text="It may have another ticker now, or Falcon does not follow it. Search for its name at the top." />;
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "America/New_York" });
  return <Company data={found} shown={shown} today={today} held={held ?? []} />;
}

export default async function CompanyPage(props: Props) {
  await requireUser();
  return (
    <Frame className={GeistSans.className}>
      <div className={app.app}>
        <Rail page={null} />
        <TopBar />
        <main className={app.canvas}>
          <Content {...props} />
        </main>
      </div>
    </Frame>
  );
}
