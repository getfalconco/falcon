import type { Metadata } from "next";
import { GeistSans } from "geist/font/sans";
import { requireUser } from "@/lib/auth/server";
import EmptyPortfolio from "./EmptyPortfolio";
import Frame from "./Frame";
import LoadFailed from "./LoadFailed";
import PortfolioOverview from "./PortfolioOverview";
import Rail from "./Rail";
import TopBar from "./TopBar";
import Analyst from "./analyst/Analyst";
import styles from "./app.module.css";
import { loadMyPortfolio } from "./my-portfolio";
import overview from "./overview.module.css";

/** The Falcon web app, served at app.getfalcon.co/ (middleware.ts). */
export const metadata: Metadata = {
  title: "Falcon",
  robots: { index: false, follow: false },
};

export default async function AppPage() {
  await requireUser();
  const portfolio = await loadMyPortfolio().catch((error: Error) => {
    console.error("portfolio:", error.message);
    return null;
  });
  return (
    <Frame className={GeistSans.className}>
      <div className={styles.app}>
        <Rail />
        <TopBar />
        <main className={`${styles.canvas} ${overview.panel}`}>{!portfolio ? <LoadFailed /> : portfolio.positions.length + portfolio.closedCount > 0 ? <PortfolioOverview portfolio={portfolio} /> : <EmptyPortfolio portfolio={portfolio} />}</main>
        <Analyst />
      </div>
    </Frame>
  );
}
