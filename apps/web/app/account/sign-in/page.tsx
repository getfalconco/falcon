import { redirect } from "next/navigation";
import { safeNext, signInPath } from "@/lib/auth/paths";
import { accountUser } from "@/lib/auth/server";
import { readNotice } from "../notice";
import SignInForm from "../SignInForm";

export default async function SignInPage({ searchParams }: { searchParams: { next?: string; notice?: string } }) {
  const next = safeNext(searchParams.next);
  const user = await accountUser();
  if (user && user !== "unknown") redirect(next);
  return <SignInForm next={next} notice={readNotice(searchParams.notice)} signInHref={signInPath(next)} signUpHref={signInPath(next, "/sign-up")} />;
}
