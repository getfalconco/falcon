import Navbar from "./components/Navbar";
import Hero from "./components/Hero";
import BrokerMarquee from "./components/BrokerMarquee";
import RunAnywhere from "./components/RunAnywhere";
import SiteFooter from "./components/SiteFooter";

export default function Home() {
  return (
    <div className="min-h-screen bg-[#fdfdfd] text-[#111111]">
      <Navbar />
      <Hero glass="silk" />
      <BrokerMarquee />
      <RunAnywhere />
      <SiteFooter />
    </div>
  );
}
