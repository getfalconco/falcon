import type { Metadata } from "next";
import { GeistSans } from "geist/font/sans";
import { Suspense } from "react";
import Frame from "../Frame";
import Rail from "../Rail";
import TopBar from "../TopBar";
import app from "../app.module.css";
import Workflows from "./Workflows";
import { stateNow } from "./pack-files";

/** Strategies made of connected boxes, served at app.getfalcon.co/workflows (middleware.ts). One of them opens with ?id=. */
export const metadata: Metadata = {
  title: "Falcon",
  robots: { index: false, follow: false },
};

export default async function WorkflowsPage() {
  const data = await stateNow();
  return (
    <Frame className={GeistSans.className}>
      <div className={app.app}>
        <Rail page="Workflows" />
        <TopBar />
        <main className={app.canvas}>
          {/* Which one is open is in the address, and that is only known in the browser. */}
          <Suspense>
            <Workflows data={data} />
          </Suspense>
        </main>
      </div>
    </Frame>
  );
}
