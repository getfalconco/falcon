import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { maySeePrices } from "@/lib/auth/price-views";
import { requireUser } from "@/lib/auth/server";
import { read as readAny } from "@/lib/falcon/db";
import { report } from "@/lib/report";
import app from "../app.module.css";
import data from "../data/data.module.css";
import { guarded } from "../data/read";
import shared from "../portfolio.module.css";
import { SawError } from "../usage/Usage";
import Decisions from "./Decisions";
import { loadMyDecisions } from "./my-decisions";

/** Trades that somebody decided on by hand, each with its reason and what came of it, served at app.getfalcon.co/decisions (middleware.ts). Only for who may see what is worked out from prices. */
export const metadata: Metadata = {
  title: "Falcon",
  robots: { index: false, follow: false },
};

async function Content() {
  const mine = await loadMyDecisions(guarded(requireUser, readAny)).catch(async (e) => (await report("Decisions page", e), "failed" as const));
  if (mine !== null && mine !== "failed") return <Decisions {...mine} />;
  return (
    <>
      {mine === "failed" && <SawError />}
      <div className={data.notice} role="alert">
        <h2>{mine === null ? "Not here yet" : "Your decisions could not be counted right now"}</h2>
        <p>{mine === null ? "Trades by hand are not switched on." : "Nothing was changed. Reload the page in a moment."}</p>
      </div>
    </>
  );
}

export default async function DecisionsPage() {
  if (!maySeePrices(await requireUser(), process.env)) notFound();
  return (
    <main className={app.canvas}>
      <div className={shared.head}>
        <h1>Your decisions</h1>
      </div>
      <div className={shared.body}>
        <Content />
      </div>
    </main>
  );
}
