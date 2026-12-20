import Navbar from "./components/Navbar";
import HeroStory from "./components/hero-story/HeroStory";
import { heroPlaceholderPath } from "./components/hero-story/frames";
import { storyView } from "./components/hero-story/view";
import BrokerMarquee from "./components/BrokerMarquee";
import RunAnywhere from "./components/RunAnywhere";
import SiteFooter from "./components/SiteFooter";
import story from "@/public/hero/story.json";

// The scroll story's data, written by scripts/hero-story.ts.
const view = storyView(story);
const placeholder = heroPlaceholderPath(view);

export default function Home() {
  return (
    <div className="min-h-screen bg-[#FAFAF8] text-[#111111]">
      <Navbar background="#FAFAF8" />
      <HeroStory view={view} placeholder={placeholder} />
      <BrokerMarquee />
      <RunAnywhere />
      <SiteFooter />
    </div>
  );
}
