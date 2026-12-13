import type { Metadata } from "next";
import PresentationGate from "./PresentationGate";

export const metadata: Metadata = {
  title: "Presentation | Falcon",
  robots: { index: false, follow: false },
};

export default function PresentationPage() {
  return <PresentationGate />;
}
