import type { Metadata } from "next";
import { Suspense } from "react";
import { maySeeForecast, maySeePrices } from "@/lib/auth/price-views";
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
import type { ShownForecast } from "../../forecast/types";
import overview from "../../overview.module.css";
import shared from "../../portfolio.module.css";
import { SawError } from "../../usage/Usage";
import { packNow } from "../../workflows/pack-files";
import Company from "../Company";
import { ExpensiveNow, LaterEverything, LaterExpensive, LaterTrades, LaterYours } from "../later";
import { Waiting } from "../Waiting";
import { loadCompany, readShown, tickerIn } from "../load";

/** What one company filed, served at app.getfalcon.co/company/AAPL (middleware.ts). Read only. */
export const metadata: Metadata = {
  title: "Falcon",
  robots: { index: false, follow: false },
};

/** Asks who it is before every question, not only once for the page. */
const read = guarded(requireUser, readAny);

/** Until the locked forecasts can be read (../../forecast/read.ts, forecastOf) there is none. */
const forecastOf = async (): Promise<ShownForecast> => ({ none: "not made yet" });

const failed = (what: string) => (error: unknown) => report(`Company page, ${what}`, error);

function Notice({ heading, title, text, isError }: { heading: string; title: string; text: string; isError?: true }) {
  return (
    <main className={app.canvas}>
      {isError && <SawError />}
      <div className={shared.head}>
        <h1>{heading}</h1>
      </div>
      <div className={shared.body}>
        <div className={data.notice}>
          <h2>{title}</h2>
          <p>{text}</p>
        </div>
      </div>
    </main>
  );
}

type Props = { params: { ticker: string }; searchParams: Parameters<typeof readShown>[0] };

export default async function CompanyPage({ params, searchParams }: Props) {
  const user = await requireUser();
  const prices = maySeePrices(user, process.env);
  const ticker = tickerIn(params.ticker);
  const shown = readShown(searchParams);
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "America/New_York" });
  const [found, here] = await Promise.all([
    ticker === null ? null : loadCompany({ ticker, today, prices, query: read, pack: packNow, financials: financialsOf, forecast: maySeeForecast(user, process.env) ? forecastOf : null, failed }).catch(async (e) => (await failed("company")(e), "failed" as const)),
    ticker === null ? null : followHere(read, ticker).catch(failed("followed companies")),
  ]);
  if (found === "failed")
    return <Notice isError heading="Company" title="Could not read the database" text="Nothing was changed. Reload the page in a moment." />;
  if (ticker === null) return <Notice heading="Company" title="This is not a ticker" text="Search for a ticker or a name at the top." />;
  if (!found) return <Notice heading="Company" title={`No company with the ticker ${ticker.toUpperCase()}`} text="It may have another ticker now, or Falcon does not follow it. Search for its name at the top." />;
  const { data: shownNow, cik, later } = found;
  const late = later && { ...later, reach: shownNow.reach };
  return (
    <main className={overview.canvas}>
      <Company
        data={shownNow}
        shown={shown}
        today={today}
        buttons={
          here && (
            <>
              <Follow {...here} atEnd />
              {prices && <Decide cik={here.cik} name={here.name} order />}
            </>
          )
        }
        {...(prices &&
          late && {
            expensive: (
              <Suspense fallback={<ExpensiveNow {...late} />}>
                <LaterExpensive {...late} />
              </Suspense>
            ),
            trades: (
              <Suspense fallback={null}>
                <LaterTrades pack={late.pack} place={late.place} />
              </Suspense>
            ),
          })}
      >
        <Suspense fallback={<Waiting rows={8} />}>
          <LaterEverything
            {...{ data: shownNow, shown, cik, today, prices, query: read, failed }}
            yours={
              late && (
                <Suspense fallback={<Waiting rows={1} />}>
                  <LaterYours pack={late.pack} place={late.place} prices={prices} />
                </Suspense>
              )
            }
          />
        </Suspense>
      </Company>
    </main>
  );
}
