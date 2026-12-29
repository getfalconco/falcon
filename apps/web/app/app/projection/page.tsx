import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { maySeePrices } from "@/lib/auth/price-views";
import { requireUser } from "@/lib/auth/server";
import { isConnected, read as readAny } from "@/lib/falcon/db";
import { report } from "@/lib/report";
import app from "../app.module.css";
import company from "../company/company.module.css";
import data from "../data/data.module.css";
import { guarded } from "../data/read";
import shared from "../portfolio.module.css";
import { SawError } from "../usage/Usage";
import { readRecord } from "./read";
import Results from "./Results";

/** How the locked projections turned out, served at app.getfalcon.co/projection (middleware.ts). Read only. */
export const metadata: Metadata = {
  title: "Falcon",
  robots: { index: false, follow: false },
};

/** Whoever may not see what comes from prices is not told that there is such a page. */
async function allowed() {
  const user = await requireUser();
  if (!maySeePrices(user, process.env)) notFound();
  return user;
}
/** Asks who it is before every question, not only once for the page. */
const read = guarded(allowed, readAny);

async function Content() {
  const record = isConnected() ? await readRecord({ prices: true, query: read }).catch((e) => report("Projection record", e)) : null;
  if (!record)
    return (
      <div className={data.notice}>
        <SawError />
        <h2>Could not read the database</h2>
        <p>Nothing was changed. Reload the page in a moment.</p>
      </div>
    );
  return (
    <div className={company.page}>
      <Results data={record} />
    </div>
  );
}

export default async function ProjectionPage() {
  await allowed();
  return (
    <main className={app.canvas}>
      <div className={shared.head}>
        <h1>Projection record</h1>
      </div>
      <div className={shared.body}>
        <Content />
      </div>
    </main>
  );
}
