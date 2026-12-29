import type { Metadata } from "next";
import { Suspense } from "react";
import { maySeePrices } from "@/lib/auth/price-views";
import { requireUser } from "@/lib/auth/server";
import { read as readAny } from "@/lib/falcon/db";
import { financialsOf } from "@/lib/falcon/financials";
import { report } from "@/lib/report";
import app from "../../app.module.css";
import data from "../../data/data.module.css";
import { guarded } from "../../data/read";
import Decide from "../../decisions/Decide";
import Follow from "../../follow/Follow";
import { followHere } from "../../follow/my-follows";
import shared from "../../portfolio.module.css";
import { SawError } from "../../usage/Usage";
import { projectionOf } from "../../projection/read";
import { packNow } from "../../workflows/pack-files";
import Company from "../Company";
import { LaterValuation, LaterYours } from "../later";
import { Waiting } from "../Waiting";
import { loadCompany, readShown, tickerIn } from "../load";

/** What one company filed, served at app.getfalcon.co/company/AAPL (middleware.ts). Read only. */
export const metadata: Metadata = {
  title: "Falcon",
  robots: { index: false, follow: false },
};

/** Asks who it is before every question, not only once for the page. */
const read = guarded(requireUser, readAny);

const failed = (what: string) => (error: unknown) => report(`Company page, ${what}`, error);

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
  const prices = maySeePrices(await requireUser(), process.env);
  const ticker = tickerIn(params.ticker);
  const shown = readShown(searchParams);
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "America/New_York" });
  const [found, here] = await Promise.all([
    ticker === null ? null : loadCompany({ ticker, page: shown.page, today, prices, query: read, pack: packNow, financials: financialsOf, projection: (query, cik) => projectionOf(cik, { prices, query }), failed }).catch(async (e) => (await failed("company")(e), "failed" as const)),
    ticker === null ? null : followHere(read, ticker).catch(failed("followed companies")),
  ]);
  if (found === "failed")
    return (
      <>
        <SawError />
        <Notice heading="Company" title="Could not read the database" text="Nothing was changed. Reload the page in a moment." />
      </>
    );
  if (ticker === null) return <Notice heading="Company" title="This is not a ticker" text="Search for a ticker or a name at the top." />;
  if (!found) return <Notice heading="Company" title={`No company with the ticker ${ticker.toUpperCase()}`} text="It may have another ticker now, or Falcon does not follow it. Search for its name at the top." />;
  const { data: shownNow, later } = found;
  return (
    <Company
      data={shownNow}
      shown={shown}
      buttons={
        here && (
          <>
            {prices && <Decide cik={here.cik} name={here.name} />}
            <Follow {...here} atEnd alone />
          </>
        )
      }
      {...(prices &&
        later && {
          valuation: (
            <Suspense fallback={<Waiting rows={3} />}>
              <LaterValuation {...later} />
            </Suspense>
          ),
        })}
      yours={
        later && (
          <Suspense fallback={<Waiting rows={1} />}>
            <LaterYours {...later} prices={prices} />
          </Suspense>
        )
      }
    />
  );
}

export default async function CompanyPage(props: Props) {
  await requireUser();
  return (
    <main className={app.canvas}>
      <Content {...props} />
    </main>
  );
}
