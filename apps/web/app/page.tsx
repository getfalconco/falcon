import Navbar from "./components/Navbar";
import HeroStory from "./components/hero-story/HeroStory";
import { heroPlaceholderPaths } from "./components/hero-story/frames";
import WhyInvestors from "./components/WhyInvestors";
import OurSystem from "./components/OurSystem";
import Founder from "./components/Founder";
import SiteFooter from "./components/SiteFooter";

const placeholder = heroPlaceholderPaths();

export default function Home() {
  return (
    <div className="min-h-screen bg-[#FAFAF8] text-[#111111]">
      <Navbar background="#FAFAF8" />
      <HeroStory placeholder={placeholder} />
      <WhyInvestors />
      <OurSystem />
      <Founder />
      <SiteFooter background="#FAFAF8" />
    </div>
  );
}
