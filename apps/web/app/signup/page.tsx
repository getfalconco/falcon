import type { Metadata } from "next";
import LoginPageClient from "../login/LoginPageClient";

export const metadata: Metadata = {
  title: "Create account | Falcon",
  description: "Create your Falcon account.",
};

export default function SignupPage() {
  return <LoginPageClient mode="signup" />;
}
