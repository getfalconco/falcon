import type { Metadata } from "next";
import { requireUser, serverClient } from "@/lib/auth/server";
import { report } from "@/lib/report";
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
    <main className={app.canvas}>
      <Workflows data={data} user={user.id} loaded={loaded} />
    </main>
  );
}
