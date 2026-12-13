import type { Metadata } from "next";
import PresentationGate from "./PresentationGate";

export const metadata: Metadata = {
  title: "Presentation | Falcon",
  robots: { index: false, follow: false },
};

export default function PresentationPage() {
  return (
    <>
      {/* The page opens dark: the body matches from the first paint, so the
          overscroll edges never flash light. */}
      <style>{"body:has(.presentation-root.f-dark){background-color:rgb(13 13 13)}"}</style>
      <PresentationGate />
    </>
  );
}
