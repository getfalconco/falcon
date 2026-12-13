import type { Metadata } from "next";
import LoginPageClient from "../sign-in/LoginPageClient";

export const metadata: Metadata = {
  title: "Sign up | Falcon",
  description: "Create your Falcon account.",
};

export default function SignupPage() {
  return <LoginPageClient mode="signup" />;
}
