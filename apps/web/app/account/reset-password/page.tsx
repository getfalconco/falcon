import { cookies } from "next/headers";
import { accountUser } from "@/lib/auth/server";
import ResetForm from "../ResetForm";
import { RESET_COOKIE } from "../reset";
import Unavailable from "../Unavailable";

export default async function ResetPasswordPage() {
  const user = await accountUser();
  if (user === "unknown") return <Unavailable />;
  return <ResetForm email={user && cookies().get(RESET_COOKIE)?.value === user.id ? user.email : null} />;
}
