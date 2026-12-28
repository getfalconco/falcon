import { redirect } from "next/navigation";
import { safeNext, signInPath } from "@/lib/auth/paths";
import { currentUser } from "@/lib/auth/server";
import SignUpForm from "../SignUpForm";

export default async function SignUpPage({ searchParams }: { searchParams: { next?: string } }) {
  const next = safeNext(searchParams.next);
  const user = await currentUser();
  if (user && user !== "unknown") redirect(next);
  return <SignUpForm next={next} signInHref={signInPath(next)} />;
}
