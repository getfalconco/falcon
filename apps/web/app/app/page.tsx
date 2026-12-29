import type { Metadata } from "next";
import { GeistSans } from "geist/font/sans";
import { Suspense } from "react";
import { requireUser } from "@/lib/auth/server";
import { report } from "@/lib/report";
import EmptyPortfolio from "./EmptyPortfolio";
import Frame from "./Frame";
import LoadFailed from "./LoadFailed";
import PortfolioOverview from "./PortfolioOverview";
import Rail from "./Rail";
import TopBar from "./TopBar";
import Analyst, { chatIsOn } from "./analyst/Analyst";
import styles from "./app.module.css";
import { loadMyPortfolio } from "./my-portfolio";
import overview from "./overview.module.css";

/** The Falcon web app, served at app.getfalcon.co/ (middleware.ts). */
export const metadata: Metadata = {
  title: "Falcon",
  robots: { index: false, follow: false },
};

async function Content() {
  const portfolio = await loadMyPortfolio().catch((error) => report("Portfolio page", error));
  if (!portfolio) return <LoadFailed />;
  return portfolio.positions.length + portfolio.closedCount > 0 ? <PortfolioOverview portfolio={portfolio} analyst={chatIsOn(process.env)} /> : <EmptyPortfolio portfolio={portfolio} />;
}

export default async function AppPage() {
  await requireUser();
  return (
    <Frame className={GeistSans.className}>
      <div className={styles.app}>
        <Rail />
        <TopBar />
        <main className={overview.canvas}>
          <Suspense
            fallback={
              <div className={overview.page}>
                <section className={`${overview.panel} ${overview.main}`}>
                  <h1>Portfolio</h1>
                  <p className={overview.none} role="status">
                    Counting your trades
                  </p>
                </section>
              </div>
            }
          >
            <Content />
          </Suspense>
        </main>
        <Analyst />
      </div>
    </Frame>
  );
}
