import Navbar from "./components/Navbar";
import HeroStory from "./components/hero-story/HeroStory";
import { heroPlaceholderPaths } from "./components/hero-story/frames";
import { storyView } from "./components/hero-story/view";
import WhyInvestors from "./components/WhyInvestors";
import OurSystem from "./components/OurSystem";
import Founder from "./components/Founder";
import SiteFooter from "./components/SiteFooter";
import story from "@/public/hero/story.json";

// The scroll story's data: one real event, generated once (public/hero/story.json).
const view = storyView(story);
const placeholder = heroPlaceholderPaths();

/** Off for now: the page is the hero and the footer. On brings back the three sections and the hero's hand-off to them. */
const SHOW_SECTIONS = false;

export default function Home() {
  return (
    <div className="min-h-screen bg-[#FAFAF8] text-[#111111]">
      <Navbar background="#FAFAF8" />
      <HeroStory view={view} placeholder={placeholder} />
      {SHOW_SECTIONS && (
        <>
          <WhyInvestors />
          <OurSystem />
          <Founder />
        </>
      )}
      {/* The hero leaves its lower third free for the first section to peek in; without one the footer moves up into it. */}
      <div className={SHOW_SECTIONS ? undefined : "md:-mt-[22svh]"}>
        <SiteFooter background="#FAFAF8" />
      </div>
    </div>
  );
}
