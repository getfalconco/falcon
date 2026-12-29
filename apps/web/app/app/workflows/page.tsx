import type { Metadata } from "next";
import { GeistSans } from "geist/font/sans";
import { Suspense } from "react";
import { requireUser, serverClient } from "@/lib/auth/server";
import { report } from "@/lib/report";
import Frame from "../Frame";
import Rail from "../Rail";
import TopBar from "../TopBar";
import app from "../app.module.css";
import Workflows from "./Workflows";
import { stateNow } from "./pack-files";
import { loadWorkflows } from "./saved";
import type { Loaded } from "./saving";

/** Strategies made of connected boxes, served at app.getfalcon.co/workflows (middleware.ts). One of them opens with ?id=. */
export const metadata: Metadata = {
  title: "Falcon",
  robots: { index: false, follow: false },
};

export default async function WorkflowsPage() {
  const user = await requireUser();
  const at = Date.now();
  const [data, loaded] = await Promise.all([
    stateNow(),
    loadWorkflows(serverClient(), user.id).then(
      (entries): Loaded => ({ user: user.id, at, entries }),
      (error) => report("Workflows page", error),
    ),
  ]);
  return (
    <Frame className={GeistSans.className}>
      <div className={app.app}>
        <Rail page="Workflows" />
        <TopBar />
        <main className={app.canvas}>
          <Suspense>
            <Workflows data={data} user={user.id} loaded={loaded} />
          </Suspense>
        </main>
      </div>
    </Frame>
  );
}
