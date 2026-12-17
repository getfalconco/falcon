import type { Metadata } from "next";
import SiteFooter from "../components/SiteFooter";
import { cachedFundView } from "@/lib/fund/cache";
import FundHeader from "./_components/FundHeader";
import FundPage from "./_components/FundPage";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Falcon Fund",
  description: "A paper-money investment office run by twenty-one agents, organized like a hedge fund and measured against the S&P 500. Every thought, message, decision and trade is public.",
};

export default async function HedgeFundPage() {
  const view = await cachedFundView();
  return (
    <div className="min-h-screen bg-[#fdfdfd] text-[#111111]">
      <FundHeader />
      <FundPage initial={view} />
      <SiteFooter />
    </div>
  );
}
