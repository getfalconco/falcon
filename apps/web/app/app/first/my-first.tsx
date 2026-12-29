import "server-only";
import Link from "next/link";
import { requireUser, serverClient } from "@/lib/auth/server";
import { report } from "@/lib/report";
import { companyPath } from "../events/types";
import { fullDate } from "../portfolio";
import { packNow } from "../workflows/pack-files";
import { loadTimes } from "../workflows/saved";
import { lastTime } from "./look";
import type { Answers, Last } from "./ready";
import { loadAnswers } from "./store";

/** What the signed-in user answered. The page can do without it. */
export async function myAnswers(): Promise<Answers | null> {
  const { id } = await requireUser();
  return loadAnswers(serverClient(), id).catch((e) => report("First answers", e));
}

/** For each workflow that is on: when its events happened last. Null: it could not be read. */
export async function lastTimes(): Promise<Map<string, Last | null> | null> {
  const { id } = await requireUser();
  try {
    const [times, pack] = await Promise.all([loadTimes(serverClient(), id), packNow()]);
    if (!pack) return null;
    const last = new Map<string, Last | null>();
    for (const { workflow, flow, until } of times) if (until === undefined) last.set(workflow, await lastTime(id, flow, pack));
    return last;
  } catch (e) {
    return report("Portfolio, the last events of the workflows", e);
  }
}

/** One line under what a workflow waits for. Without an answer there is none. */
export async function LastTime({ times, id }: { times: ReturnType<typeof lastTimes> | null; id: string }) {
  const last = (await times)?.get(id);
  if (last === undefined) return null;
  if (last === null) return <p>This has not happened yet in the data that Falcon has.</p>;
  return (
    <p>
      The last time this happened was on {fullDate(last.day)}, at <Link href={companyPath(last.ticker)}>{last.name}</Link>.
    </p>
  );
}
