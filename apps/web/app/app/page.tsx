import type { Metadata } from "next";
import { Suspense } from "react";
import { requireUser } from "@/lib/auth/server";
import { read } from "@/lib/falcon/db";
import { report } from "@/lib/report";
import EmptyPortfolio from "./EmptyPortfolio";
import LoadFailed from "./LoadFailed";
import PortfolioOverview from "./PortfolioOverview";
import Analyst, { chatIsOn } from "./analyst/Analyst";
import { guarded } from "./data/read";
import Followed from "./follow/Followed";
import { loadFollowed } from "./follow/my-follows";
import { loadMyPortfolio } from "./my-portfolio";
import overview from "./overview.module.css";

/** The Falcon web app, served at app.getfalcon.co/ (middleware.ts). */
export const metadata: Metadata = {
  title: "Falcon",
  robots: { index: false, follow: false },
};

/** The page does not wait for this list. */
async function Following({ list }: { list: ReturnType<typeof loadFollowed> | Promise<null> }) {
  const followed = await list;
  return followed && <Followed {...followed} />;
}

async function Content() {
  const list = loadFollowed(guarded(requireUser, read)).catch((error) => report("Portfolio page, followed companies", error));
  const portfolio = await loadMyPortfolio().catch((error) => report("Portfolio page", error));
  if (!portfolio) return <LoadFailed />;
  const following = (
    <Suspense fallback={null}>
      <Following list={list} />
    </Suspense>
  );
  return portfolio.positions.length + portfolio.closedCount > 0 ? <PortfolioOverview portfolio={portfolio} analyst={chatIsOn(process.env)} following={following} /> : <EmptyPortfolio portfolio={portfolio} following={following} />;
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
