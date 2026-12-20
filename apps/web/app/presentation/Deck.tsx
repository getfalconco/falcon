"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Maximize2, Minimize2 } from "lucide-react";
import { EASE } from "@meridian/ui";
import { cn } from "@/lib/utils";
import type { OrbColors } from "@/components/ui/orb";

/** WebGL, client only. */
const Orb = dynamic(() => import("@/components/ui/orb"), { ssr: false });

/**
 * The pitch deck after the language screen: one React slide per screen,
 * filling the viewport edge to edge. Each slide is laid out on a 1600 x 900
 * box, scaled to fit and centred; the corner labels sit in the viewport's
 * corners. Only the cover carries the orb's arch; the rest is plain type.
 * A click anywhere, Right, Space or PageDown goes on; Left or PageUp goes
 * back; F or the corner control toggles browser full screen.
 */

export type Language = "en" | "tr";
type Txt = { en: string; tr: string };
type T = (v: Txt) => string;

const L = (en: string, tr: string): Txt => ({ en, tr });

const W = 1600;
const H = 900;

/** The cover waits for the language screen to leave and the page to turn light. */
const COVER_DELAY = 0.75;

// Shared type.
const HEADING = "font-serif font-normal [line-height:1.08] tracking-[-0.02em] text-fore";
const BODY = "font-serif text-[20px] [line-height:1.5] text-fore-3";
const SOURCE = "text-[14px] [line-height:1.4] text-quiet";

/** Bracketed values are still to be filled in: they read quieter. */
const isTodo = (s: string) => s.startsWith("[");

/** Where the product screenshot will go. */
function Shot({ label, className }: { label: string; className?: string }) {
  return (
    <div className={cn("flex items-center justify-center rounded-[18px] border border-line/10 bg-line/[0.03] px-6 text-center", className)}>
      <span className="text-[15px] [line-height:1.4] text-quiet">{label}</span>
    </div>
  );
}

/** A big serif figure over its description and source. */
function Stat({ value, text, source, size = 64 }: { value: string; text: string; source?: string; size?: number }) {
  return (
    <div>
      <p className={cn(HEADING, "whitespace-nowrap")} style={{ fontSize: size }}>
        {value}
      </p>
      <p className={cn(BODY, "mt-4 text-[19px]")}>{text}</p>
      {source ? <p className={cn(SOURCE, "mt-3")}>{source}</p> : null}
    </div>
  );
}

/** A content slide's frame: the serif heading and an optional lead. */
function Frame({ title, lead, children, width = 1120 }: { title: string; lead?: string; children?: ReactNode; width?: number }) {
  return (
    <>
      <div className="absolute inset-x-[120px] top-[140px]">
        <h2 className={cn(HEADING, "text-[60px]")} style={{ maxWidth: width }}>
          {title}
        </h2>
        {lead ? <p className="mt-6 max-w-[980px] font-serif text-[23px] [line-height:1.45] text-fore-3">{lead}</p> : null}
      </div>
      {children}
    </>
  );
}

/** `kicker`: the small label in the top left corner. `orb`: the cover's arch. `cover`: no page badge. */
type Slide = { kicker?: Txt; orb?: boolean; cover?: boolean; render: (t: T, intro: boolean) => ReactNode };

/** Entrances for the cover: rise a little and settle, one after another. */
const rise = (delay: number) => ({
  initial: { opacity: 0, y: 10, filter: "blur(4px)" },
  animate: { opacity: 1, y: 0, filter: "blur(0px)", transition: { duration: 0.7, ease: EASE, delay } },
});

function TitlePage({ t, intro, title, subtitle, tagline }: { t: T; intro: boolean; title: string; subtitle?: Txt; tagline: ReactNode }) {
  const d = intro ? COVER_DELAY : 0;
  return (
    <>
      <div className="absolute inset-0 flex flex-col items-center justify-center pt-[54px] text-center">
        <motion.h1 className="font-serif text-[164px] font-normal leading-none tracking-[-0.02em] text-fore" {...rise(d + 0.65)}>
          {title}
        </motion.h1>
        {subtitle ? (
          <motion.p className="mt-6 font-serif text-[20px] text-fore-3" {...rise(d + 0.8)}>
            {t(subtitle)}
          </motion.p>
        ) : null}
      </div>
      <motion.div className="absolute inset-x-[80px] bottom-[96px] text-center font-serif text-[27px] text-fore" {...rise(d + 0.95)}>
        {tagline}
      </motion.div>
    </>
  );
}

const SLIDES: Slide[] = [
  // 1. Cover
  {
    kicker: L("Every morning,\na portfolio summary\nfor investors.", "Yatırımcılar için\nher sabah\nportföy özeti."),
    orb: true,
    cover: true,
    render: (t, intro) => (
      <TitlePage
        t={t}
        intro={intro}
        title="Falcon"
        subtitle={L("Investor Presentation", "Yatırımcı Sunumu")}
        tagline={t(L("Your portfolio every morning, clear and simple.", "Portföyün her sabah, açık ve net."))}
      />
    ),
  },

  // 2. The problem
  {
    kicker: L("The problem", "Sorun"),
    render: (t) => (
      <Frame title={t(L("Individual investors decide on headlines, not on analysis.", "Bireysel yatırımcılar analizle değil, manşetlerle karar veriyor."))}>
        <div className="absolute left-[120px] top-[400px] grid w-[1300px] grid-cols-3 gap-[72px]">
          <Stat
            value={t(L("1 in 5", "5'te 1"))}
            text={t(
              L(
                "Only about one in five individual investors showed real stock-picking skill in a large study of brokerage accounts.",
                "Aracı kurum hesapları üzerine büyük bir çalışmada, bireysel yatırımcıların yalnızca yaklaşık beşte biri gerçek hisse seçme becerisi gösterdi.",
              ),
            )}
            source="Coval, Hirshleifer & Shumway"
          />
          <Stat
            value={t(L("In the news", "Haberlerde"))}
            text={t(
              L(
                "Individual investors tend to buy the stocks that grab their attention: the ones in the news or making big moves that day.",
                "Bireysel yatırımcılar dikkatlerini çeken hisseleri alma eğiliminde: o gün haberlerde olanları ya da sert hareket edenleri.",
              ),
            )}
            source={'Barber & Odean, "All That Glitters"'}
          />
          <Stat
            value={t(L("6 minutes", "6 dakika"))}
            text={t(
              L(
                "The median investor spends about six minutes looking into a stock before trading it.",
                "Ortanca yatırımcı bir hisseyi alıp satmadan önce onu yaklaşık altı dakika inceliyor.",
              ),
            )}
            source="Laarits & Wurgler, NBER"
          />
        </div>
        <p className="absolute bottom-[96px] left-[120px] font-serif text-[32px] text-fore">
          {t(L("Falcon does the analysis they skip.", "Falcon, onların atladığı analizi yapar."))}
        </p>
      </Frame>
    ),
  },

  // 3. The solution
  {
    kicker: L("The solution", "Çözüm"),
    render: (t) => (
      <>
        <div className="absolute left-[120px] right-[120px] top-[140px]">
          <h2 className={cn(HEADING, "max-w-[1120px] text-[60px]")}>
            {t(
              L(
                "Every investor gets their own investment office, working on their portfolio 24/7.",
                "Her yatırımcının, portföyü üzerinde 7/24 çalışan kendi yatırım ofisi olur.",
              ),
            )}
          </h2>
          <div className="mt-[72px] grid grid-cols-3 gap-[64px]">
            {[
              [L("A morning note", "Sabah notu"), L("Before the market opens, written for the stocks you own.", "Piyasa açılmadan önce, sahip olduğun hisseler için yazılır.")],
              [L("An alert", "Uyarı"), L("When something important happens to one of your holdings.", "Hisselerinden birinde önemli bir şey olduğunda.")],
              [L("An answer", "Cevap"), L("Whenever you ask, with the sources behind it.", "Ne zaman sorsan, arkasındaki kaynaklarla birlikte.")],
            ].map(([title, text]) => (
              <div key={title.en} className="border-t border-line/15 pt-6">
                <p className={cn(HEADING, "text-[34px]")}>{t(title)}</p>
                <p className={cn(BODY, "mt-3")}>{t(text)}</p>
              </div>
            ))}
          </div>
          <p className={cn(BODY, "mt-[64px] max-w-[1080px] text-[19px] text-quiet")}>
            {t(
              L(
                "Behind it, a team of AI agents reads the filings, news and earnings behind every stock you own and tests each idea against history. Every number comes from data, not from the AI, and every finding shows how it was found.",
                "Arkasında, sahip olduğun her hissenin resmi bildirimlerini, haberlerini ve bilançolarını okuyan ve her fikri geçmiş veriyle test eden bir yapay zeka ajan ekibi var. Her sayı yapay zekadan değil veriden gelir ve her bulgu nasıl bulunduğunu gösterir.",
              ),
            )}
          </p>
        </div>
      </>
    ),
  },

  // 4. How it works
  {
    render: (t) => (
      <Frame title={t(L("How it works", "Nasıl çalışır"))}>
        <div className="absolute left-[120px] top-[290px] grid w-[1360px] grid-cols-4 gap-[40px]">
          {[
            [
              L("Screenshot: start options", "Ekran görüntüsü: başlangıç seçenekleri"),
              L("Start with your portfolio, or from scratch", "Portföyünle ya da sıfırdan başla"),
              L(
                "Link your brokerage read-only, upload a screenshot from any broker app, or start empty and let Falcon research a list worth following.",
                "Aracı kurumunu salt okunur bağla, herhangi bir aracı kurum uygulamasından ekran görüntüsü yükle ya da boş başla, Falcon takip etmeye değer bir liste araştırsın.",
              ),
            ],
            [
              L("Screenshot: setup wizard", "Ekran görüntüsü: kurulum sihirbazı"),
              L("Make Falcon yours", "Falcon'u kendine göre ayarla"),
              L("Two minutes: how you invest, what to watch, when to hear from Falcon.", "İki dakika: nasıl yatırım yaptığın, neyi izleyeceği, Falcon'dan ne zaman haber alacağın."),
            ],
            [
              L("Screenshot: Meet Falcon message", "Ekran görüntüsü: Meet Falcon mesajı"),
              L("Falcon gets to work", "Falcon işe koyulur"),
              L("Within minutes, its first message: what it found that you didn't know.", "Dakikalar içinde ilk mesajı gelir: bilmediğin neyi bulduğunu anlatır."),
            ],
            [
              L("Screenshot: morning note", "Ekran görüntüsü: sabah notu"),
              L("Stay ahead every day", "Her gün bir adım önde ol"),
              L("A morning note before the open, alerts that matter, answers whenever you ask.", "Açılıştan önce bir sabah notu, önemli uyarılar ve ne zaman sorsan cevaplar."),
            ],
          ].map(([shot, title, text], i) => (
            <div key={title.en}>
              <Shot label={t(shot)} className="h-[240px]" />
              <p className="mt-7 font-serif text-[22px] text-quiet">{i + 1}</p>
              <p className={cn(HEADING, "mt-1 text-[27px] [line-height:1.15]")}>{t(title)}</p>
              <p className={cn(BODY, "mt-3 text-[17px]")}>{t(text)}</p>
            </div>
          ))}
        </div>
      </Frame>
    ),
  },

  // 5. What you can do
  {
    render: (t) => (
      <Frame title={t(L("What you can do with Falcon", "Falcon ile neler yapabilirsin"))}>
        <div className="absolute left-[120px] top-[300px] grid w-[1320px] grid-cols-3 gap-x-[72px] gap-y-[56px]">
          {[
            [L("Ask anything", "Her şeyi sor"), L("Any question about a stock, a sector or your portfolio. Answers come with sources and charts.", "Bir hisse, bir sektör ya da portföyün hakkında her soru. Cevaplar kaynak ve grafiklerle gelir.")],
            [
              L("Test any strategy", "Her stratejiyi test et"),
              L(
                "Describe a strategy in plain words. Falcon tests it on historical data and shows how it would have done.",
                "Bir stratejiyi sade kelimelerle anlat. Falcon onu geçmiş veride test eder ve nasıl sonuç verirdi, gösterir.",
              ),
            ],
            [
              L("Set your own agent", "Kendi ajanını kur"),
              L(
                "Something to watch but no time to watch it? Give it to an agent that works on it for you.",
                "İzlemen gereken bir şey var ama vaktin yok mu? Onu senin için takip eden bir ajana ver.",
              ),
            ],
            [
              L("Understand every word", "Her kelimeyi anla"),
              L(
                "Select any term or sentence to see what it means in that context, in plain words.",
                "Herhangi bir terimi ya da cümleyi seç, o bağlamda ne anlama geldiğini sade kelimelerle gör.",
              ),
            ],
            [L("Falcon Duo", "Falcon Duo"), L("A paper copy of your portfolio that Falcon tries to improve in your own style.", "Portföyünün, Falcon'un senin tarzında iyileştirmeye çalıştığı kağıt üzerindeki kopyası.")],
            [
              L("Any broker, any country", "Her aracı kurum, her ülke"),
              L(
                "Connect read-only, or upload a screenshot from any broker app, wherever you invest.",
                "Nerede yatırım yaparsan yap, salt okunur bağlan ya da herhangi bir aracı kurum uygulamasından ekran görüntüsü yükle.",
              ),
            ],
          ].map(([title, text]) => (
            <div key={title.en} className="border-t border-line/15 pt-6">
              <p className={cn(HEADING, "text-[30px]")}>{t(title)}</p>
              <p className={cn(BODY, "mt-3 text-[18px]")}>{t(text)}</p>
            </div>
          ))}
        </div>
      </Frame>
    ),
  },

  // 6. Ask Falcon anything
  {
    render: (t) => (
      <>
        <div className="absolute left-[120px] top-[140px] w-[640px]">
          <h2 className={cn(HEADING, "text-[60px]")}>{t(L("Ask Falcon anything", "Falcon'a her şeyi sor"))}</h2>
          <p className="mt-6 font-serif text-[23px] [line-height:1.45] text-fore-3">
            {t(L("Questions a general chatbot can't answer, because Falcon works on its own data.", "Genel bir sohbet botunun cevaplayamayacağı sorular, çünkü Falcon kendi verisiyle çalışır."))}
          </p>
          <ul className="mt-10 space-y-5">
            {[
              L("Reads the company's own filings: 10-K, 10-Q, 8-K and insider trades.", "Şirketin kendi bildirimlerini okur: 10-K, 10-Q, 8-K ve içeriden işlemler."),
              L("Knows what options are pricing in before earnings.", "Bilanço öncesinde opsiyonların neyi fiyatladığını bilir."),
              L(
                "Answers in charts: line and area, histogram, scatter, heatmap, candlestick and surface.",
                "Grafiklerle cevap verir: çizgi ve alan, histogram, dağılım, ısı haritası, mum ve yüzey.",
              ),
              L(
                "Tests a strategy you describe on historical data, with returns, risk and drawdown in one panel.",
                "Anlattığın bir stratejiyi geçmiş veride test eder, getiri, risk ve düşüşü tek panelde gösterir.",
              ),
            ].map((item) => (
              <li key={item.en} className={cn(BODY, "flex gap-4 text-[18px]")}>
                <span className="mt-[13px] h-[5px] w-[5px] shrink-0 rounded-full bg-fore/60" aria-hidden />
                <span>{t(item)}</span>
              </li>
            ))}
          </ul>
        </div>
        <Shot label={t(L("Screenshot: a Falcon AI answer with a chart", "Ekran görüntüsü: grafikli bir Falcon AI cevabı"))} className="absolute right-[120px] top-[150px] h-[600px] w-[660px]" />
      </>
    ),
  },

  // 7. Set your own agent
  {
    render: (t) => (
      <Frame
        title={t(L("Set your own agent", "Kendi ajanını kur"))}
        lead={t(
          L(
            "Tell Falcon what to watch. An agent does it for you and reports back the moment it matters.",
            "Falcon'a neyi izleyeceğini söyle. Bir ajan bunu senin için yapar ve önemli olduğu anda haber verir.",
          ),
        )}
      >
        <div className="absolute left-[120px] top-[400px] w-[1220px]">
          <div className="relative grid grid-cols-4 gap-[48px]">
            <div className="absolute left-[11px] right-[48px] top-[11px] h-px bg-line/15" aria-hidden />
            {[
              [L("You say", "Sen söylersin"), L('"When NVDA reports earnings, analyze it for me."', '"NVDA bilanço açıkladığında benim için analiz et."')],
              [L("The agent waits", "Ajan bekler"), L("It watches for the filing and the release, day and night.", "Gece gündüz bildirimi ve açıklamayı izler.")],
              [
                L("It analyzes", "Analiz eder"),
                L(
                  "What changed, what it means for the company, and how it compares with what was expected.",
                  "Ne değişti, şirket için ne anlama geliyor, beklentilerle nasıl karşılaştırılıyor.",
                ),
              ],
              [
                L("You learn in minutes", "Dakikalar içinde öğrenirsin"),
                L(
                  "Whether the news matters for you, and whether the move is already priced in.",
                  "Haberin senin için önemli olup olmadığını ve hareketin zaten fiyatlanıp fiyatlanmadığını.",
                ),
              ],
            ].map(([title, text], i) => (
              <div key={title.en} className="relative">
                <span className="relative flex h-[23px] w-[23px] items-center justify-center rounded-full border border-line/25 bg-canvas text-[12px] font-medium text-fore">
                  {i + 1}
                </span>
                <p className={cn(HEADING, "mt-6 text-[28px] [line-height:1.15]")}>{t(title)}</p>
                <p className={cn(BODY, "mt-3 text-[18px]", i === 0 && "font-serif text-[21px] text-fore")}>{t(text)}</p>
              </div>
            ))}
          </div>
        </div>
        <p className={cn(BODY, "absolute bottom-[100px] left-[120px] max-w-[1180px] text-[18px] text-quiet")}>
          {t(
            L(
              "Other examples: a supplier's guidance changes, tanker traffic through Hormuz drops, an insider sells.",
              "Başka örnekler: bir tedarikçinin beklentisi değişir, Hürmüz'den geçen tanker trafiği düşer, bir yönetici hisse satar.",
            ),
          )}
        </p>
      </Frame>
    ),
  },

  // 8. Behind Falcon
  {
    render: (t) => (
      <Frame
        width={1360}
        title={t(L("Behind Falcon: a team, not one model", "Falcon'un arkasında tek bir model değil, bir ekip var"))}
        lead={t(
          L(
            "Each finding passes through the same office before it reaches you, and every step is recorded.",
            "Her bulgu sana ulaşmadan önce aynı ofisten geçer ve her adım kaydedilir.",
          ),
        )}
      >
        <div className="absolute left-[120px] top-[400px] flex w-[1360px] items-start">
          {[
            [L("Data", "Veri"), L("Prices, options, filings, news, calendars", "Fiyatlar, opsiyonlar, bildirimler, haberler, takvimler")],
            [L("Analysts", "Analistler"), L("One per sector, write what happened and why it matters", "Her sektöre bir tane, ne olduğunu ve neden önemli olduğunu yazar")],
            [L("Quant", "Kantitatif"), L("Tests every claim against history, in code", "Her iddiayı kodla geçmiş veriye karşı test eder")],
            [L("Risk", "Risk"), L("Measures concentration and hidden exposure", "Yoğunlaşmayı ve gizli riskleri ölçer")],
            [L("Compliance", "Uyum"), L("Blocks unsourced numbers and advice", "Kaynaksız sayıları ve tavsiyeyi engeller")],
            [L("Falcon", "Falcon"), L("Writes to you in plain words", "Sana sade kelimelerle yazar")],
          ].map(([title, text], i, all) => (
            <div key={title.en} className="flex flex-1 items-start">
              <div className="flex-1">
                <p className={cn(HEADING, "text-[28px]", i === all.length - 1 && "text-fore")}>{t(title)}</p>
                <p className={cn(BODY, "mt-3 pr-2 text-[16px] [line-height:1.45]")}>{t(text)}</p>
              </div>
              {i < all.length - 1 ? (
                <svg viewBox="0 0 24 24" className="mx-2 mt-[10px] h-[18px] w-[18px] shrink-0 text-faint" aria-hidden>
                  <path d="M4 12h15m-5-5 5 5-5 5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              ) : null}
            </div>
          ))}
        </div>
        <p className={cn(BODY, "absolute left-[120px] top-[600px] max-w-[1100px] text-[18px] text-quiet")}>
          {t(
            L(
              "Each company is analysed once and reused for every investor who holds it, so cost grows with stocks covered, not with users.",
              "Her şirket bir kez analiz edilir ve onu tutan her yatırımcı için yeniden kullanılır, bu yüzden maliyet kullanıcı sayısıyla değil, takip edilen hisse sayısıyla büyür.",
            ),
          )}
        </p>
      </Frame>
    ),
  },

  // 9. Data
  {
    render: (t) => (
      <Frame title={t(L("Data most investors never see", "Çoğu yatırımcının hiç görmediği veriler"))}>
        <div className="absolute left-[120px] top-[300px] grid w-[1320px] grid-cols-3 gap-x-[80px] gap-y-[56px]">
          <Stat size={56} value={t(L("33,000+", "33.000+"))} text={t(L("News stories collected and classified by impact on each company", "Toplanan ve her şirkete etkisine göre sınıflandırılan haber"))} />
          <Stat
            size={56}
            value="28"
            text={t(
              L(
                "Shipping chokepoints tracked, Hormuz to Panama, with tanker counts against last year",
                "Hürmüz'den Panama'ya izlenen deniz ticareti boğazı, tanker sayıları geçen yılla karşılaştırmalı",
              ),
            )}
          />
          <Stat
            size={56}
            value={t(L("1,581", "1.581"))}
            text={t(L("Supplier and customer links between companies, each checked against filings", "Şirketler arası tedarikçi ve müşteri bağlantısı, her biri bildirimlerle doğrulanmış"))}
          />
          <Stat
            size={56}
            value={t(L("8,384", "8.384"))}
            text={t(L("Earnings reports used to test Falcon's earnings move model", "Falcon'un bilanço hareketi modelini test etmek için kullanılan bilanço raporu"))}
          />
          <Stat
            size={56}
            value={t(L("Options", "Opsiyonlar"))}
            text={t(L("US options data to see what the market is pricing in before events", "Olaylardan önce piyasanın neyi fiyatladığını görmek için ABD opsiyon verisi"))}
          />
          <Stat
            size={56}
            value={t(L("Filings", "Bildirimler"))}
            text={t(L("10-K, 10-Q, 8-K, insider trades and short interest, read automatically", "10-K, 10-Q, 8-K, içeriden işlemler ve açığa satış verisi, otomatik okunur"))}
          />
        </div>
      </Frame>
    ),
  },

  // 10. Falcon Duo
  {
    render: (t) => (
      <>
        <div className="absolute left-[120px] top-[140px] w-[680px]">
          <h2 className={cn(HEADING, "text-[72px]")}>Falcon Duo</h2>
          <p className="mt-5 font-serif text-[30px] [line-height:1.25] text-fore-3">
            {t(L("Your portfolio, your rules, a little better.", "Senin portföyün, senin kuralların, biraz daha iyisi."))}
          </p>
          <ul className="mt-10 space-y-5">
            {[
              L(
                "If you turn it on, Falcon runs a paper copy of your portfolio and tries to improve it in your own style.",
                "Açarsan Falcon portföyünün kağıt üzerinde bir kopyasını çalıştırır ve onu senin tarzında iyileştirmeye çalışır.",
              ),
              L("Same kinds of assets, similar risk, and your reasons for each stock.", "Aynı tür varlıklar, benzer risk ve her hisse için senin gerekçelerin."),
              L(
                "Every change comes with an explanation. You see side by side how the copy does against you.",
                "Her değişiklik bir açıklamayla gelir. Kopyanın sana karşı nasıl gittiğini yan yana görürsün.",
              ),
              L(
                "Your real account is never touched. Duo's trades are ideas to look into, not advice.",
                "Gerçek hesabına asla dokunulmaz. Duo'nun işlemleri incelenecek fikirlerdir, tavsiye değildir.",
              ),
            ].map((item) => (
              <li key={item.en} className={cn(BODY, "flex gap-4 text-[18px]")}>
                <span className="mt-[13px] h-[5px] w-[5px] shrink-0 rounded-full bg-fore/60" aria-hidden />
                <span>{t(item)}</span>
              </li>
            ))}
          </ul>
        </div>
        <Shot label={t(L("Screenshot: Falcon Duo card", "Ekran görüntüsü: Falcon Duo kartı"))} className="absolute right-[120px] top-[150px] h-[600px] w-[620px]" />
      </>
    ),
  },

  // 11. Competition
  {
    render: (t) => {
      const yes = L("Yes", "Evet");
      const check = L("[check]", "[kontrol et]");
      const rows: Txt[][] = [
        [L("Writes to you before you ask", "Sen sormadan sana yazar"), yes, check, check, check],
        [L("Custom agents that watch for you", "Senin için izleyen özel ajanlar"), yes, check, L("Agents (announced)", "Ajanlar (duyuruldu)"), check],
        [L("AI paper copy of your portfolio", "Portföyünün yapay zeka ile kağıt üzerinde kopyası"), L("Falcon Duo", "Falcon Duo"), L("Twin", "Twin"), check, check],
        [L("Works with any broker", "Her aracı kurumla çalışır"), L("Yes, incl. screenshots", "Evet, ekran görüntüleri dahil"), L("SnapTrade brokers", "SnapTrade aracı kurumları"), L("Own accounts", "Kendi hesapları"), check],
        [L("Shipping, options and filings data in answers", "Cevaplarda deniz taşımacılığı, opsiyon ve bildirim verisi"), yes, L("Filings, options flow", "Bildirimler, opsiyon akışı"), check, check],
        [L("Price", "Fiyat"), L("[price]", "[fiyat]"), L("$49/mo Pro", "Aylık 49 $ Pro"), check, check],
      ];
      return (
        <Frame title={t(L("Competition", "Rakipler"))}>
          <table className="absolute left-[120px] top-[240px] w-[1360px] table-fixed border-collapse text-left">
            <colgroup>
              <col className="w-[440px]" />
              <col />
              <col />
              <col />
              <col />
            </colgroup>
            <thead>
              <tr className="border-b border-line/15">
                <th className="pb-4" />
                {["Falcon", "Rallies", "Robinhood", "Seeking Alpha"].map((name, i) => (
                  <th key={name} className={cn("pb-4 font-serif text-[26px] font-normal", i === 0 ? "text-fore" : "text-fore-3")}>
                    {name}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row[0].en} className="border-b border-line/10">
                  {row.map((cell, i) => {
                    const text = t(cell);
                    return (
                      <td
                        key={i}
                        className={cn(
                          "py-[13px] pr-6 align-top font-serif text-[18px] [line-height:1.35]",
                          i === 0 ? "text-fore-3" : i === 1 ? "font-medium text-fore" : "text-fore-3",
                          isTodo(text) && "font-normal text-faint",
                        )}
                      >
                        {text}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
          <p className="absolute bottom-[80px] left-[120px] max-w-[1200px] font-serif text-[24px] [line-height:1.3] text-fore">
            {t(
              L(
                "Most tools answer when you ask. Falcon works on your portfolio before you do, with any broker.",
                "Çoğu araç sen sorunca cevap verir. Falcon, hangi aracı kurumla olursa olsun, sen başlamadan portföyün üzerinde çalışır.",
              ),
            )}
          </p>
        </Frame>
      );
    },
  },

  // 12. Market
  {
    kicker: L("Market", "Pazar"),
    render: (t) => (
      <Frame
        title={t(L("Individual investors are a large market, and they already pay for better tools.", "Bireysel yatırımcılar büyük bir pazar ve daha iyi araçlar için zaten para ödüyorlar."))}
      >
        <div className="absolute left-[120px] top-[360px] grid w-[1300px] grid-cols-3 gap-[72px]">
          <Stat value={t(L("156M", "156 milyon"))} text={t(L("US adults own stocks, directly or through funds", "ABD'li yetişkin, doğrudan ya da fonlar aracılığıyla hisse sahibi"))} source={t(L("Gallup, April 2026", "Gallup, Nisan 2026"))} />
          <Stat value={t(L("28.7M", "28,7 milyon"))} text={t(L("Funded customers on Robinhood alone", "Yalnızca Robinhood'da parası yatırılmış müşteri"))} source="Robinhood, 2026" />
          <Stat
            value={t(L("5.2M", "5,2 milyon"))}
            text={t(L("Of them pay for Robinhood Gold, up 34% in a year", "Bunların Robinhood Gold için ödeme yapanı, bir yılda %34 artış"))}
            source={t(L("Robinhood Q3 2026 results", "Robinhood 2026 3. çeyrek sonuçları"))}
          />
        </div>
        <p className={cn(BODY, "absolute left-[120px] top-[620px] max-w-[1180px] text-[18px] text-quiet")}>
          {t(
            L(
              "Falcon is global from day one: any broker, any country. First users come from Turkey, where we have a network and rivals don't serve investors in their currency.",
              "Falcon ilk günden küresel: her aracı kurum, her ülke. İlk kullanıcılar, ağımızın olduğu ve rakiplerin yatırımcılara kendi para birimlerinde hizmet vermediği Türkiye'den geliyor.",
            ),
          )}
        </p>
      </Frame>
    ),
  },

  // 13. Business model
  {
    render: (t) => (
      <Frame title={t(L("Business model", "İş modeli"))}>
        <div className="absolute left-[120px] top-[300px] grid w-[1200px] grid-cols-2 gap-[96px]">
          {[
            [
              L("Now", "Şimdi"),
              L("14-day free trial, then a monthly or yearly subscription.", "14 günlük ücretsiz deneme, ardından aylık ya da yıllık abonelik."),
              L("[price per month] / [price per year]", "[aylık fiyat] / [yıllık fiyat]"),
            ],
            [
              L("Next", "Sonra"),
              L("The same analyst inside licensed brokers' apps, under their brand.", "Aynı analist, lisanslı aracı kurumların uygulamalarında, onların markasıyla."),
              L("B2B: more revenue and a cleaner regulatory path", "B2B: daha fazla gelir ve daha temiz bir düzenleyici yol"),
            ],
          ].map(([title, text, note]) => (
            <div key={title.en} className="border-t border-line/15 pt-7">
              <p className={cn(HEADING, "text-[44px]")}>{t(title)}</p>
              <p className={cn(BODY, "mt-5 text-[22px] text-fore")}>{t(text)}</p>
              <p className={cn(BODY, "mt-4 text-[18px]", isTodo(t(note)) ? "text-faint" : "text-quiet")}>{t(note)}</p>
            </div>
          ))}
        </div>
        <p className={cn(BODY, "absolute bottom-[100px] left-[120px] max-w-[1080px] text-[18px] text-quiet")}>
          {t(
            L(
              "Costs stay low because company analysis is shared across users: estimated about $4 per user per month at 1,000 users.",
              "Şirket analizi kullanıcılar arasında paylaşıldığı için maliyetler düşük kalır: 1.000 kullanıcıda kullanıcı başına aylık yaklaşık 4 $ olarak tahmin ediliyor.",
            ),
          )}
        </p>
      </Frame>
    ),
  },

  // 14. Where we are
  {
    render: (t) => (
      <>
        <div className="absolute left-[120px] right-[120px] top-[140px]">
          <h2 className={cn(HEADING, "text-[60px]")}>{t(L("Where we are", "Neredeyiz"))}</h2>
          <div className="mt-[80px] grid grid-cols-3 gap-[72px]">
            <div>
              <Stat
                value={t(L("~85%", "~%85"))}
                text={t(
                  L(
                    "Lower daily AI cost: about $46 a day on Dec 10, about $6 on Dec 19, while the product does more",
                    "Daha düşük günlük yapay zeka maliyeti: 10 Aralık'ta günde yaklaşık 46 $, 19 Aralık'ta yaklaşık 6 $, ürün daha fazlasını yaparken",
                  ),
                )}
                source="Anthropic Console"
              />
              {/* The two days from the text, drawn to scale. */}
              <div className="mt-6 space-y-2 text-[13px] text-quiet">
                {[
                  [L("Dec 10", "10 Ara"), 46],
                  [L("Dec 19", "19 Ara"), 6],
                ].map(([day, value]) => (
                  <div key={(day as Txt).en} className="flex items-center gap-3">
                    <span className="w-[52px] shrink-0">{t(day as Txt)}</span>
                    <span className="h-[8px] rounded-full bg-fore/70" style={{ width: `${((value as number) / 46) * 220}px` }} />
                    <span className="tabular-nums">{t(L(`$${value as number}`, `${value as number} $`))}</span>
                  </div>
                ))}
              </div>
            </div>
            <Stat
              value={t(L("Built", "Hazır"))}
              text={t(
                L(
                  "Portfolio import, Falcon AI with charts and backtests, the daily summary, the analyst office and Falcon Duo",
                  "Portföy içe aktarma, grafikli ve geriye dönük testli Falcon AI, günlük özet, analist ofisi ve Falcon Duo",
                ),
              )}
              source={t(L("Working product, app.getfalcon.co", "Çalışan ürün, app.getfalcon.co"))}
            />
            <Stat value="1" text={t(L("Person built all of it", "Kişi hepsini kurdu"))} source={t(L("Solo founder, no employees", "Tek kurucu, çalışan yok"))} />
          </div>
        </div>
        <p className="absolute bottom-[96px] left-[120px] font-serif text-[28px] text-fore">
          {t(L("Next: first users, feedback from working analysts, then paid plans.", "Sırada: ilk kullanıcılar, çalışan analistlerden geri bildirim, sonra ücretli planlar."))}
        </p>
      </>
    ),
  },

  // 15. Team
  {
    render: (t) => (
      <Frame title={t(L("Team", "Ekip"))}>
        <div className="absolute left-[120px] top-[290px] flex w-[1220px] gap-[72px]">
          <Shot label={t(L("Photo", "Fotoğraf"))} className="h-[320px] w-[280px] shrink-0" />
          <div>
            <p className={cn(HEADING, "text-[44px]")}>Kuzey Kovalak</p>
            <p className="mt-3 font-serif text-[20px] text-fore-3">{t(L("Founder, 16. Solo founder, no employees yet.", "Kurucu, 16 yaşında. Tek kurucu, henüz çalışan yok."))}</p>
            <ul className="mt-8 space-y-4">
              {[
                L("Building software and projects since age 8.", "8 yaşından beri yazılım ve projeler geliştiriyor."),
                L(
                  "Made games played more than 100 million times, and sold his game studio to Rivrs (France, with offices in France and Vietnam) in early 2026.",
                  "100 milyondan fazla oynanan oyunlar yaptı ve oyun stüdyosunu 2026 başında Rivrs'a sattı (Fransa, ofisleri Fransa ve Vietnam'da).",
                ),
                L("Built Falcon's product, data pipelines and agent system alone.", "Falcon'un ürününü, veri altyapısını ve ajan sistemini tek başına kurdu."),
                L(
                  "Ships fast: setup flow, first message, Falcon Duo and the analyst office in one week.",
                  "Hızlı teslim eder: kurulum akışı, ilk mesaj, Falcon Duo ve analist ofisi tek haftada.",
                ),
              ].map((item) => (
                <li key={item.en} className={cn(BODY, "flex gap-4 text-[18px]")}>
                  <span className="mt-[13px] h-[5px] w-[5px] shrink-0 rounded-full bg-fore/60" aria-hidden />
                  <span>{t(item)}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
        <p className={cn(BODY, "absolute bottom-[96px] left-[120px] max-w-[1180px] text-[18px] text-quiet")}>
          {t(L("First hire with the round: a part-time analyst to check what Falcon writes.", "Turla ilk işe alım: Falcon'un yazdıklarını kontrol edecek yarı zamanlı bir analist."))}
        </p>
      </Frame>
    ),
  },

  // 16. The ask
  {
    kicker: L("The ask", "Yatırım talebi"),
    render: (t) => (
      <Frame title={t(L("[amount] for [equity % or SAFE terms]", "[hisse % veya SAFE koşulları] karşılığında [tutar]"))}>
        <div className="absolute left-[120px] top-[320px] grid w-[1280px] grid-cols-2 gap-[96px]">
          <div>
            <div className="flex justify-between border-b border-line/15 pb-4 font-serif text-[26px] text-fore">
              <span>{t(L("Use of funds", "Fonların kullanımı"))}</span>
              <span>{t(L("Share", "Pay"))}</span>
            </div>
            {[
              L("AI and infrastructure", "Yapay zeka ve altyapı"),
              L("Data licenses", "Veri lisansları"),
              L("Part-time analyst", "Yarı zamanlı analist"),
              L("Marketing and first users", "Pazarlama ve ilk kullanıcılar"),
              L("Company setup and legal", "Şirket kuruluşu ve hukuk"),
            ].map((row) => (
              <div key={row.en} className="flex justify-between border-b border-line/10 py-[15px] font-serif text-[19px] text-fore-3">
                <span>{t(row)}</span>
                <span className="text-faint">[%]</span>
              </div>
            ))}
          </div>
          <div>
            <p className="border-b border-line/15 pb-4 font-serif text-[26px] text-fore">{t(L("12-month milestones", "12 aylık hedefler"))}</p>
            {[
              L("[number] paying users", "[sayı] ödeme yapan kullanıcı"),
              L("Morning notes and alerts live for every user", "Sabah notları ve uyarılar her kullanıcı için yayında"),
              L("Custom agents and Falcon Duo live", "Özel ajanlar ve Falcon Duo yayında"),
              L("First broker pilot", "İlk aracı kurum pilotu"),
            ].map((row) => (
              <p key={row.en} className="border-b border-line/10 py-[15px] font-serif text-[19px] text-fore-3">
                {t(row)}
              </p>
            ))}
          </div>
        </div>
      </Frame>
    ),
  },

  // 17. Close
  {
    cover: true,
    render: (t, intro) => (
      <TitlePage
        t={t}
        intro={intro}
        title="Falcon"
        subtitle={L("Wall Street has analysts. Now you do too.", "Wall Street'in analistleri var. Artık senin de var.")}
        tagline={
          <span className="inline-flex gap-[56px] font-sans text-[18px] text-fore-3">
            <span>getfalcon.co</span>
            <span>hello@getfalcon.co</span>
          </span>
        }
      />
    ),
  },
];

const PAGE: Record<Language, string> = { en: "Page", tr: "Sayfa" };
const FULL_SCREEN: Record<Language, [enter: string, leave: string]> = {
  en: ["Full screen", "Exit full screen"],
  tr: ["Tam ekran", "Tam ekrandan çık"],
};

function toggleFullScreen() {
  if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
  else void document.documentElement.requestFullscreen?.().catch(() => {});
}

export default function Deck({ language, orbColors, reduce }: { language: Language; orbColors: OrbColors; reduce: boolean }) {
  const [index, setIndex] = useState(0);
  /** The viewport in design units: scale fits the 1600 x 900 box, width and height fill the rest. */
  const [view, setView] = useState({ scale: 0, width: W, height: H });
  const [fullScreen, setFullScreen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  /** Only the first sight of the cover waits for the language screen. */
  const introRef = useRef(true);
  useEffect(() => {
    if (index !== 0) introRef.current = false;
  }, [index]);

  const go = useCallback((step: number) => setIndex((i) => Math.min(SLIDES.length - 1, Math.max(0, i + step))), []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest("input, textarea, select, [contenteditable='true']")) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "ArrowRight" || e.key === " " || e.key === "PageDown") {
        e.preventDefault();
        go(1);
      } else if (e.key === "ArrowLeft" || e.key === "PageUp") {
        e.preventDefault();
        go(-1);
      } else if (e.key.toLowerCase() === "f") {
        toggleFullScreen();
      }
    };
    const onFullScreen = () => setFullScreen(Boolean(document.fullscreenElement));
    window.addEventListener("keydown", onKey);
    document.addEventListener("fullscreenchange", onFullScreen);
    return () => {
      window.removeEventListener("keydown", onKey);
      document.removeEventListener("fullscreenchange", onFullScreen);
    };
  }, [go]);

  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const measure = () => {
      const w = el.clientWidth;
      const h = el.clientHeight;
      if (!w || !h) return;
      const scale = Math.min(w / W, h / H);
      setView({ scale, width: w / scale, height: h / scale });
    };
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    measure();
    return () => observer.disconnect();
  }, []);

  const t: T = (v) => v[language];
  const slide = SLIDES[index];
  const intro = index === 0 && introRef.current;
  const { scale, width, height } = view;

  return (
    <div
      ref={rootRef}
      lang={language}
      className="fixed inset-0 z-10 cursor-default select-none overflow-hidden bg-canvas"
      onClick={() => go(1)}
    >
      <AnimatePresence initial={false}>
        <motion.section
          key={index}
          aria-roledescription="slide"
          aria-label={`${PAGE[language]} ${index + 1} / ${SLIDES.length}`}
          className="absolute inset-0"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1, transition: { duration: reduce ? 0.2 : 0.55, ease: EASE } }}
          exit={{ opacity: 0, transition: { duration: reduce ? 0.15 : 0.35, ease: EASE } }}
        >
          {slide.orb ? (
            <motion.div
              className="absolute inset-0"
              initial={{ opacity: intro ? 0 : 1 }}
              animate={{ opacity: 1, transition: { duration: reduce ? 0.3 : 1.6, ease: EASE, delay: reduce || !intro ? 0 : COVER_DELAY } }}
            >
              <Orb className="absolute inset-0" colors={orbColors} still={reduce} />
            </motion.div>
          ) : null}
          {scale > 0 ? (
            <div className="absolute left-0 top-0 origin-top-left" style={{ width, height, transform: `scale(${scale})` }}>
              {slide.kicker ? (
                <motion.p
                  className="absolute left-[56px] top-[52px] whitespace-pre-line text-[14px] font-medium [line-height:1.35] text-fore"
                  {...(intro ? rise(COVER_DELAY + 0.5) : {})}
                >
                  {t(slide.kicker)}
                </motion.p>
              ) : null}
              <div className="absolute" style={{ left: (width - W) / 2, top: (height - H) / 2, width: W, height: H }}>
                {slide.render(t, intro)}
              </div>
              {slide.cover ? null : (
                <p className="absolute bottom-[48px] right-[56px] text-[14px] tabular-nums text-quiet">
                  {PAGE[language]} {index + 1} / {SLIDES.length}
                </p>
              )}
            </div>
          ) : null}
        </motion.section>
      </AnimatePresence>

      <button
        type="button"
        aria-label={FULL_SCREEN[language][fullScreen ? 1 : 0]}
        onClick={(e) => {
          e.stopPropagation();
          toggleFullScreen();
        }}
        className="absolute bottom-3 left-3 z-10 flex h-8 w-8 items-center justify-center rounded-md text-quiet opacity-40 outline-none transition-opacity hover:opacity-100 focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-fore/30"
      >
        {fullScreen ? <Minimize2 className="h-4 w-4" aria-hidden /> : <Maximize2 className="h-4 w-4" aria-hidden />}
      </button>
    </div>
  );
}
