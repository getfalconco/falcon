import type { Metadata } from "next";
import { requireUser } from "@/lib/auth/server";
import { report } from "@/lib/report";
import EmptyPortfolio from "./EmptyPortfolio";
import LoadFailed from "./LoadFailed";
import PortfolioOverview from "./PortfolioOverview";
import Analyst, { chatIsOn } from "./analyst/Analyst";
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
    <>
      <main className={overview.canvas}>
        <Content />
      </main>
      <Analyst />
    </>
  );
}
