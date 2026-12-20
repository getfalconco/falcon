import Navbar from "../components/Navbar";
import Bosphorus from "./Bosphorus";
import JoinForm from "./JoinForm";

export const metadata = { title: "Join the waitlist | Falcon" };

export default function WaitlistPage() {
  return (
    <div className="min-h-screen bg-[#FAFAF8] text-[#1c1c1c]">
      <Navbar background="#FAFAF8" />
      {/* Phones: the form, then the art. Wider: the form in the sky over the art's left side, clear of the ship. */}
      <div className="relative flex flex-col">
        <div className="order-2 md:order-none">
          <Bosphorus />
        </div>
        <div className="order-1 pt-28 md:pointer-events-none md:absolute md:inset-0 md:order-none md:pt-0">
          <div className="mx-auto flex h-full max-w-[1440px] items-start px-6 sm:px-8 md:pt-[17vh] lg:px-10">
            <div className="md:pointer-events-auto">
              <JoinForm />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
