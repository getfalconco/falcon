import type { Metadata } from "next";
import LoginPageClient from "./LoginPageClient";

export const metadata: Metadata = {
  title: "Sign in | Falcon",
  description: "Sign in to your Falcon account.",
};

export default function LoginPage() {
  return <LoginPageClient />;
}
