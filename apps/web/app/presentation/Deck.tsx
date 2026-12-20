"use client";

import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Maximize2, Minimize2 } from "lucide-react";
import { EASE } from "@meridian/ui";

/**
 * The pitch deck after the language screen, set like Falcon_Pitch_Deck.pptx:
 * plain white slides, Calibri-metric sans (Carlito), the deck's own grey
 * panels and the same positions. Each slide is laid out on a 1600 x 900 box
 * (the pptx's 13.33 x 7.5 in page, 1 pt = 5/3 units), scaled to fit and
 * centred on a white viewport. A click anywhere, Right, Space or PageDown
 * goes on; Left or PageUp goes back; F or the corner control toggles browser
 * full screen.
 */

export type Language = "en" | "tr";
type Txt = { en: string; tr: string };
type T = (v: Txt) => string;

const L = (en: string, tr: string): Txt => ({ en, tr });

const W = 1600;
const H = 900;

/** PowerPoint points to slide units. */
const pt = (size: number) => (size * 5) / 3;

/** The pptx theme ("Falcon Plain"). */
const INK = "#111111";
const GREY = "#595959";
const PANEL = "#F2F2F2";
const LINE = "#D9D9D9";
const WHITE = "#FFFFFF";

const FONT = "var(--font-carlito), var(--font-carlito-latin-ext), Calibri, Carlito, sans-serif";

type Anchor = "t" | "ctr" | "b";
const JUSTIFY: Record<Anchor, CSSProperties["justifyContent"]> = { t: "flex-start", ctr: "center", b: "flex-end" };

/** A pptx text box: absolute, no insets unless given, text anchored top, middle or bottom. */
function Box({
  x,
  y,
  w,
  h,
  anchor = "t",
  pad,
  children,
}: {
  x: number;
  y: number;
  w: number;
  h: number;
  anchor?: Anchor;
  pad?: [number, number];
  children: ReactNode;
}) {
  return (
    <div
      className="absolute flex flex-col"
      style={{
        left: x,
        top: y,
        width: w,
        minHeight: h,
        justifyContent: JUSTIFY[anchor],
        padding: pad ? `${pad[0]}px ${pad[1]}px` : undefined,
      }}
    >
      {children}
    </div>
  );
}

/** One paragraph: size in points, single line spacing as in PowerPoint. */
function P({
  size,
  bold,
  color = INK,
  align,
  pre,
  children,
}: {
  size: number;
  bold?: boolean;
  color?: string;
  align?: "left" | "center";
  pre?: boolean;
  children: ReactNode;
}) {
  return (
    <p
      style={{
        fontSize: pt(size),
        lineHeight: 1.22,
        fontWeight: bold ? 700 : 400,
        color,
        textAlign: align,
        whiteSpace: pre ? "pre-wrap" : undefined,
      }}
    >
      {children}
    </p>
  );
}

/** A filled rectangle; `border` draws the pptx's thin grey outline. */
function Panel({ x, y, w, h, fill = PANEL, border }: { x: number; y: number; w: number; h: number; fill?: string; border?: boolean }) {
  return (
    <div
      className="absolute"
      style={{ left: x, top: y, width: w, height: h, background: fill, boxShadow: border ? `inset 0 0 0 1.25px ${LINE}` : undefined }}
      aria-hidden
    />
  );
}

/** The slide heading: 36 pt bold, left, centred in its band. */
function Title({ children }: { children: ReactNode }) {
  return (
    <Box x={72} y={54} w={1456} h={96} anchor="ctr">
      <P size={36} bold>
        {children}
      </P>
    </Box>
  );
}

/** Where a product screenshot will go: grey panel, thin outline, centred label. */
function Shot({ x, y, w, h, label }: { x: number; y: number; w: number; h: number; label: string }) {
  return (
    <>
      <Panel x={x} y={y} w={w} h={h} border />
      <Box x={x + 24} y={y} w={w - 48} h={h} anchor="ctr">
        <P size={12} color={GREY} align="center">
          {label}
        </P>
      </Box>
    </>
  );
}

/** A bulleted list: hanging indent of 0.375 in, space after each item. */
function Bullets({ x, y, w, items, after }: { x: number; y: number; w: number; items: string[]; after: number }) {
  return (
    <ul className="absolute" style={{ left: x, top: y, width: w }}>
      {items.map((item) => (
        <li key={item} className="relative" style={{ paddingLeft: 45, marginBottom: pt(after), fontSize: pt(16), lineHeight: 1.22, color: INK }}>
          <span className="absolute left-0" aria-hidden>
            {"\u2022"}
          </span>
          {item}
        </li>
      ))}
    </ul>
  );
}

/** A big bold figure over its text and source, as on the problem, market and progress slides. */
function Stat({ x, y, value, text, source, textY, sourceY }: { x: number; y: number; value: string; text: string; source: string; textY: number; sourceY: number }) {
  return (
    <>
      <Box x={x} y={y} w={445} h={120}>
        <P size={44} bold>
          {value}
        </P>
      </Box>
      <Box x={x} y={textY} w={445} h={156}>
        <P size={16}>{text}</P>
      </Box>
      <Box x={x} y={sourceY} w={445} h={48}>
        <P size={11} color={GREY}>
          {source}
        </P>
      </Box>
    </>
  );
}

/** Three columns on a 1456 wide row. */
const COL3 = [72, 577, 1083];

/** The two rows of three grey cards (slides 5 and 9). */
function CardGrid({ t, cards, headSize }: { t: T; cards: [Txt, Txt][]; headSize: number }) {
  return (
    <>
      {cards.map(([head, text], i) => {
        const x = [72, 573, 1075][i % 3];
        const y = i < 3 ? 180 : 504;
        return (
          <div key={head.en}>
            <Panel x={x} y={y} w={453} h={282} />
            <Box x={x + 30} y={y + 26} w={393} h={60}>
              <P size={headSize} bold>
                {t(head)}
              </P>
            </Box>
            <Box x={x + 30} y={y + 94} w={393} h={174}>
              <P size={14} color={GREY}>
                {t(text)}
              </P>
            </Box>
          </div>
        );
      })}
    </>
  );
}

/** A plain table in the pptx's style: thin grey grid, grey header row, cells centred vertically. */
function Table({
  x,
  y,
  cols,
  rowHeight,
  size,
  head,
  rows,
}: {
  x: number;
  y: number;
  cols: number[];
  rowHeight: number;
  size: number;
  head: string[];
  rows: string[][];
}) {
  const cell: CSSProperties = {
    border: `1.25px solid ${LINE}`,
    padding: "4.8px 12px",
    height: rowHeight,
    verticalAlign: "middle",
    textAlign: "left",
    fontSize: pt(size),
    lineHeight: 1.22,
    color: INK,
  };
  return (
    <table className="absolute table-fixed border-collapse" style={{ left: x, top: y, width: cols.reduce((a, b) => a + b, 0) }}>
      <colgroup>
        {cols.map((w, i) => (
          <col key={i} style={{ width: w }} />
        ))}
      </colgroup>
      <thead>
        <tr>
          {head.map((text, i) => (
            <th key={i} style={{ ...cell, background: PANEL, fontWeight: 700 }}>
              {text}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row[0]}>
            {row.map((text, i) => (
              <td key={i} style={{ ...cell, fontWeight: 400 }}>
                {text}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** The cover and the closing slide: bold name centred, grey lines under it. */
function TitlePage({ lines }: { lines: string[] }) {
  return (
    <>
      <Box x={72} y={312} w={1456} h={144} anchor="b" pad={[6, 12]}>
        <P size={54} bold align="center">
          Falcon
        </P>
      </Box>
      <Box x={72} y={468} w={1456} h={96} pad={[6, 12]}>
        {lines.map((line) => (
          <P key={line} size={22} color={GREY} align="center" pre>
            {line}
          </P>
        ))}
      </Box>
    </>
  );
}

const TAGLINE = L("Wall Street has analysts. Now you do too.", "Wall Street'in analistleri var. Artık senin de var.");

const SLIDES: ((t: T) => ReactNode)[] = [
  // 1. Cover
  (t) => <TitlePage lines={[t(TAGLINE)]} />,

  // 2. The problem
  (t) => (
    <>
      <Title>{t(L("The problem", "Sorun"))}</Title>
      <Box x={72} y={168} w={1456} h={108}>
        <P size={22}>{t(L("Individual investors decide on headlines, not on analysis.", "Bireysel yatırımcılar analizle değil, manşetlerle karar veriyor."))}</P>
      </Box>
      {(
        [
          [
            L("1 in 5", "5'te 1"),
            L(
              "Only about one in five individual investors showed real stock-picking skill in a large study of brokerage accounts.",
              "Aracı kurum hesapları üzerine büyük bir çalışmada, bireysel yatırımcıların yalnızca yaklaşık beşte biri gerçek hisse seçme becerisi gösterdi.",
            ),
            L("Coval, Hirshleifer & Shumway", "Coval, Hirshleifer & Shumway"),
          ],
          [
            L("In the news", "Haberlerde"),
            L(
              "Individual investors tend to buy the stocks that grab their attention: the ones in the news or making big moves that day.",
              "Bireysel yatırımcılar dikkatlerini çeken hisseleri alma eğiliminde: o gün haberlerde olanları ya da sert hareket edenleri.",
            ),
            L('Barber & Odean, "All That Glitters"', 'Barber & Odean, "All That Glitters"'),
          ],
          [
            L("6 minutes", "6 dakika"),
            L(
              "The median investor spends about six minutes looking into a stock before trading it.",
              "Ortanca yatırımcı bir hisseyi alıp satmadan önce onu yaklaşık altı dakika inceliyor.",
            ),
            L("Laarits & Wurgler, NBER", "Laarits & Wurgler, NBER"),
          ],
        ] as Txt[][]
      ).map(([value, text, source], i) => (
        <Stat key={value.en} x={COL3[i]} y={312} textY={450} sourceY={660} value={t(value)} text={t(text)} source={t(source)} />
      ))}
      <Box x={72} y={744} w={1456} h={60}>
        <P size={18} bold>
          {t(L("Falcon does the analysis they skip.", "Falcon, onların atladığı analizi yapar."))}
        </P>
      </Box>
    </>
  ),

  // 3. The solution
  (t) => (
    <>
      <Title>{t(L("The solution", "Çözüm"))}</Title>
      <Box x={72} y={168} w={1456} h={108}>
        <P size={22}>
          {t(
            L(
              "Every investor gets their own investment office, working on their portfolio 24/7.",
              "Her yatırımcının, portföyü üzerinde 7/24 çalışan kendi yatırım ofisi olur.",
            ),
          )}
        </P>
      </Box>
      {[
        [L("A morning note", "Sabah notu"), L("Before the market opens, written for the stocks you own.", "Piyasa açılmadan önce, sahip olduğun hisseler için yazılır.")],
        [L("An alert", "Uyarı"), L("When something important happens to one of your holdings.", "Hisselerinden birinde önemli bir şey olduğunda.")],
        [L("An answer", "Cevap"), L("Whenever you ask, with the sources behind it.", "Ne zaman sorsan, arkasındaki kaynaklarla birlikte.")],
      ].map(([head, text], i) => (
        <div key={head.en}>
          <Panel x={COL3[i]} y={312} w={445} h={288} />
          <Box x={COL3[i] + 36} y={348} w={373} h={72}>
            <P size={22} bold>
              {t(head)}
            </P>
          </Box>
          <Box x={COL3[i] + 36} y={432} w={373} h={144}>
            <P size={16}>{t(text)}</P>
          </Box>
        </div>
      ))}
      <Box x={72} y={648} w={1456} h={120}>
        <P size={16} color={GREY}>
          {t(
            L(
              "Behind it, a team of AI agents reads the filings, news and earnings behind every stock you own and tests each idea against history. Every number comes from data, not from the AI, and every finding shows how it was found.",
              "Arkasında, sahip olduğun her hissenin resmi bildirimlerini, haberlerini ve bilançolarını okuyan ve her fikri geçmiş veriyle test eden bir yapay zeka ajan ekibi var. Her sayı yapay zekadan değil veriden gelir ve her bulgu nasıl bulunduğunu gösterir.",
            ),
          )}
        </P>
      </Box>
    </>
  ),

  // 4. How it works
  (t) => (
    <>
      <Title>{t(L("How it works", "Nasıl çalışır"))}</Title>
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
      ].map(([shot, head, text], i) => {
        const x = [72, 446, 821, 1195][i];
        return (
          <div key={head.en}>
            <Shot x={x} y={174} w={332} h={300} label={t(shot)} />
            <Box x={x} y={504} w={60} h={60}>
              <P size={24} bold>
                {i + 1}
              </P>
            </Box>
            <Box x={x} y={570} w={332} h={96}>
              <P size={17} bold>
                {t(head)}
              </P>
            </Box>
            <Box x={x} y={672} w={332} h={156}>
              <P size={14} color={GREY}>
                {t(text)}
              </P>
            </Box>
          </div>
        );
      })}
    </>
  ),

  // 5. What you can do
  (t) => (
    <>
      <Title>{t(L("What you can do with Falcon", "Falcon ile neler yapabilirsin"))}</Title>
      <CardGrid
        t={t}
        headSize={19}
        cards={[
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
            L("Something to watch but no time to watch it? Give it to an agent that works on it for you.", "İzlemen gereken bir şey var ama vaktin yok mu? Onu senin için takip eden bir ajana ver."),
          ],
          [
            L("Understand every word", "Her kelimeyi anla"),
            L("Select any term or sentence to see what it means in that context, in plain words.", "Herhangi bir terimi ya da cümleyi seç, o bağlamda ne anlama geldiğini sade kelimelerle gör."),
          ],
          [L("Falcon Duo", "Falcon Duo"), L("A paper copy of your portfolio that Falcon tries to improve in your own style.", "Portföyünün, Falcon'un senin tarzında iyileştirmeye çalıştığı kağıt üzerindeki kopyası.")],
          [
            L("Any broker, any country", "Her aracı kurum, her ülke"),
            L(
              "Connect read-only, or upload a screenshot from any broker app, wherever you invest.",
              "Nerede yatırım yaparsan yap, salt okunur bağlan ya da herhangi bir aracı kurum uygulamasından ekran görüntüsü yükle.",
            ),
          ],
        ]}
      />
    </>
  ),

  // 6. Ask Falcon anything
  (t) => (
    <>
      <Title>{t(L("Ask Falcon anything", "Falcon'a her şeyi sor"))}</Title>
      <Box x={72} y={174} w={720} h={108}>
        <P size={20} bold>
          {t(L("Questions a general chatbot can't answer, because Falcon works on its own data.", "Genel bir sohbet botunun cevaplayamayacağı sorular, çünkü Falcon kendi verisiyle çalışır."))}
        </P>
      </Box>
      <Bullets
        x={72}
        y={300}
        w={720}
        after={10}
        items={[
          t(L("Reads the company's own filings: 10-K, 10-Q, 8-K and insider trades.", "Şirketin kendi bildirimlerini okur: 10-K, 10-Q, 8-K ve içeriden işlemler.")),
          t(L("Knows what options are pricing in before earnings.", "Bilanço öncesinde opsiyonların neyi fiyatladığını bilir.")),
          t(
            L(
              "Answers in charts: line and area, histogram, scatter, heatmap, candlestick and surface.",
              "Grafiklerle cevap verir: çizgi ve alan, histogram, dağılım, ısı haritası, mum ve yüzey.",
            ),
          ),
          t(
            L(
              "Tests a strategy you describe on historical data, with returns, risk and drawdown in one panel.",
              "Anlattığın bir stratejiyi geçmiş veride test eder, getiri, risk ve düşüşü tek panelde gösterir.",
            ),
          ),
        ]}
      />
      <Shot x={852} y={174} w={676} h={600} label={t(L("Screenshot: a Falcon AI answer with a chart", "Ekran görüntüsü: grafikli bir Falcon AI cevabı"))} />
    </>
  ),

  // 7. Set your own agent
  (t) => (
    <>
      <Title>{t(L("Set your own agent", "Kendi ajanını kur"))}</Title>
      <Box x={72} y={168} w={1456} h={108}>
        <P size={22}>
          {t(L("Tell Falcon what to watch. An agent does it for you and reports back the moment it matters.", "Falcon'a neyi izleyeceğini söyle. Bir ajan bunu senin için yapar ve önemli olduğu anda haber verir."))}
        </P>
      </Box>
      {[
        [L("You say", "Sen söylersin"), L('"When NVDA reports earnings, analyze it for me."', '"NVDA bilanço açıkladığında benim için analiz et."')],
        [L("The agent waits", "Ajan bekler"), L("It watches for the filing and the release, day and night.", "Gece gündüz bildirimi ve açıklamayı izler.")],
        [
          L("It analyzes", "Analiz eder"),
          L("What changed, what it means for the company, and how it compares with what was expected.", "Ne değişti, şirket için ne anlama geliyor, beklentilerle nasıl karşılaştırılıyor."),
        ],
        [
          L("You learn in minutes", "Dakikalar içinde öğrenirsin"),
          L("Whether the news matters for you, and whether the move is already priced in.", "Haberin senin için önemli olup olmadığını ve hareketin zaten fiyatlanıp fiyatlanmadığını."),
        ],
      ].map(([head, text], i) => {
        const x = [72, 448, 824, 1200][i];
        const dark = i === 0;
        return (
          <div key={head.en}>
            <Panel x={x} y={312} w={328} h={312} fill={dark ? INK : PANEL} />
            <Box x={x + 30} y={336} w={60} h={60}>
              <P size={22} bold color={dark ? WHITE : INK}>
                {i + 1}
              </P>
            </Box>
            {/* Heading and text in one column, so a two-line Turkish heading pushes the text down. */}
            <Box x={x + 30} y={402} w={268} h={210}>
              <div style={{ minHeight: 66, paddingBottom: 6 }}>
                <P size={18} bold color={dark ? WHITE : INK}>
                  {t(head)}
                </P>
              </div>
              <P size={14} color={dark ? WHITE : GREY}>
                {t(text)}
              </P>
            </Box>
          </div>
        );
      })}
      <Box x={72} y={672} w={1456} h={72}>
        <P size={16} color={GREY}>
          {t(
            L(
              "Other examples: a supplier's guidance changes, tanker traffic through Hormuz drops, an insider sells.",
              "Başka örnekler: bir tedarikçinin beklentisi değişir, Hürmüz'den geçen tanker trafiği düşer, bir yönetici hisse satar.",
            ),
          )}
        </P>
      </Box>
    </>
  ),

  // 8. Behind Falcon
  (t) => (
    <>
      <Title>{t(L("Behind Falcon: a team, not one model", "Falcon'un arkasında tek bir model değil, bir ekip var"))}</Title>
      <Box x={72} y={168} w={1456} h={108}>
        <P size={22}>
          {t(L("Each finding passes through the same office before it reaches you, and every step is recorded.", "Her bulgu sana ulaşmadan önce aynı ofisten geçer ve her adım kaydedilir."))}
        </P>
      </Box>
      {[
        [L("Data", "Veri"), L("Prices, options, filings, news, calendars", "Fiyatlar, opsiyonlar, bildirimler, haberler, takvimler")],
        [L("Analysts", "Analistler"), L("One per sector, write what happened and why it matters", "Her sektöre bir tane, ne olduğunu ve neden önemli olduğunu yazar")],
        [L("Quant", "Kantitatif"), L("Tests every claim against history, in code", "Her iddiayı kodla geçmiş veriye karşı test eder")],
        [L("Risk", "Risk"), L("Measures concentration and hidden exposure", "Yoğunlaşmayı ve gizli riskleri ölçer")],
        [L("Compliance", "Uyum"), L("Blocks unsourced numbers and advice", "Kaynaksız sayıları ve tavsiyeyi engeller")],
        [L("Falcon", "Falcon"), L("Writes to you in plain words", "Sana sade kelimelerle yazar")],
      ].map(([head, text], i, all) => {
        const x = [72, 320, 567, 815, 1063, 1310][i];
        const dark = i === all.length - 1;
        return (
          <div key={head.en}>
            <Panel x={x} y={324} w={218} h={264} fill={dark ? INK : PANEL} />
            <Box x={x + 24} y={348} w={170} h={60}>
              <P size={18} bold color={dark ? WHITE : INK}>
                {t(head)}
              </P>
            </Box>
            <Box x={x + 24} y={420} w={170} h={156}>
              <P size={13} color={dark ? WHITE : GREY}>
                {t(text)}
              </P>
            </Box>
            {dark ? null : (
              <Box x={[290, 537, 785, 1033, 1280][i]} y={426} w={30} h={48} anchor="ctr">
                <P size={16} color={GREY} align="center">
                  {"\u2192"}
                </P>
              </Box>
            )}
          </div>
        );
      })}
      <Box x={72} y={648} w={1456} h={108}>
        <P size={16} color={GREY}>
          {t(
            L(
              "Each company is analysed once and reused for every investor who holds it, so cost grows with stocks covered, not with users.",
              "Her şirket bir kez analiz edilir ve onu tutan her yatırımcı için yeniden kullanılır, bu yüzden maliyet kullanıcı sayısıyla değil, takip edilen hisse sayısıyla büyür.",
            ),
          )}
        </P>
      </Box>
    </>
  ),

  // 9. Data
  (t) => (
    <>
      <Title>{t(L("Data most investors never see", "Çoğu yatırımcının hiç görmediği veriler"))}</Title>
      <CardGrid
        t={t}
        headSize={30}
        cards={[
          [L("33,000+", "33.000+"), L("News stories collected and classified by impact on each company", "Toplanan ve her şirkete etkisine göre sınıflandırılan haber")],
          [
            L("28", "28"),
            L("Shipping chokepoints tracked, Hormuz to Panama, with tanker counts against last year", "Hürmüz'den Panama'ya izlenen deniz ticareti boğazı, tanker sayıları geçen yılla karşılaştırmalı"),
          ],
          [L("1,581", "1.581"), L("Supplier and customer links between companies, each checked against filings", "Şirketler arası tedarikçi ve müşteri bağlantısı, her biri bildirimlerle doğrulanmış")],
          [L("8,384", "8.384"), L("Earnings reports used to test Falcon's earnings move model", "Falcon'un bilanço hareketi modelini test etmek için kullanılan bilanço raporu")],
          [L("Options", "Opsiyonlar"), L("US options data to see what the market is pricing in before events", "Olaylardan önce piyasanın neyi fiyatladığını görmek için ABD opsiyon verisi")],
          [L("Filings", "Bildirimler"), L("10-K, 10-Q, 8-K, insider trades and short interest, read automatically", "10-K, 10-Q, 8-K, içeriden işlemler ve açığa satış verisi, otomatik okunur")],
        ]}
      />
    </>
  ),

  // 10. Falcon Duo
  (t) => (
    <>
      <Title>Falcon Duo</Title>
      <Box x={72} y={174} w={696} h={108}>
        <P size={22} bold>
          {t(L("Your portfolio, your rules, a little better.", "Senin portföyün, senin kuralların, biraz daha iyisi."))}
        </P>
      </Box>
      <Bullets
        x={72}
        y={300}
        w={696}
        after={10}
        items={[
          t(
            L(
              "If you turn it on, Falcon runs a paper copy of your portfolio and tries to improve it in your own style.",
              "Açarsan Falcon portföyünün kağıt üzerinde bir kopyasını çalıştırır ve onu senin tarzında iyileştirmeye çalışır.",
            ),
          ),
          t(L("Same kinds of assets, similar risk, and your reasons for each stock.", "Aynı tür varlıklar, benzer risk ve her hisse için senin gerekçelerin.")),
          t(
            L(
              "Every change comes with an explanation. You see side by side how the copy does against you.",
              "Her değişiklik bir açıklamayla gelir. Kopyanın sana karşı nasıl gittiğini yan yana görürsün.",
            ),
          ),
          t(
            L(
              "Your real account is never touched. Duo's trades are ideas to look into, not advice.",
              "Gerçek hesabına asla dokunulmaz. Duo'nun işlemleri incelenecek fikirlerdir, tavsiye değildir.",
            ),
          ),
        ]}
      />
      <Shot x={840} y={174} w={688} h={600} label={t(L("Screenshot: Falcon Duo card", "Ekran görüntüsü: Falcon Duo kartı"))} />
    </>
  ),

  // 11. Competition
  (t) => {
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
      <>
        <Title>{t(L("Competition", "Rakipler"))}</Title>
        <Table
          x={72}
          y={180}
          cols={[480, 264, 240, 228, 244]}
          rowHeight={72}
          size={14}
          head={["", "Falcon", "Rallies", "Robinhood", "Seeking Alpha"]}
          rows={rows.map((row) => row.map(t))}
        />
        <Box x={72} y={720} w={1456} h={72}>
          <P size={16} color={GREY}>
            {t(
              L(
                "Most tools answer when you ask. Falcon works on your portfolio before you do, with any broker.",
                "Çoğu araç sen sorunca cevap verir. Falcon, hangi aracı kurumla olursa olsun, sen başlamadan portföyün üzerinde çalışır.",
              ),
            )}
          </P>
        </Box>
      </>
    );
  },

  // 12. Market
  (t) => (
    <>
      <Title>{t(L("Market", "Pazar"))}</Title>
      <Box x={72} y={168} w={1456} h={108}>
        <P size={22}>
          {t(L("Individual investors are a large market, and they already pay for better tools.", "Bireysel yatırımcılar büyük bir pazar ve daha iyi araçlar için zaten para ödüyorlar."))}
        </P>
      </Box>
      {(
        [
          [L("156M", "156 milyon"), L("US adults own stocks, directly or through funds", "ABD'li yetişkin, doğrudan ya da fonlar aracılığıyla hisse sahibi"), L("Gallup, April 2026", "Gallup, Nisan 2026")],
          [L("28.7M", "28,7 milyon"), L("Funded customers on Robinhood alone", "Yalnızca Robinhood'da parası yatırılmış müşteri"), L("Robinhood, 2026", "Robinhood, 2026")],
          [
            L("5.2M", "5,2 milyon"),
            L("Of them pay for Robinhood Gold, up 34% in a year", "Bunların Robinhood Gold için ödeme yapanı, bir yılda %34 artış"),
            L("Robinhood Q3 2026 results", "Robinhood 2026 3. çeyrek sonuçları"),
          ],
        ] as Txt[][]
      ).map(([value, text, source], i) => (
        <Stat key={value.en} x={COL3[i]} y={300} textY={438} sourceY={600} value={t(value)} text={t(text)} source={t(source)} />
      ))}
      <Box x={72} y={696} w={1456} h={108}>
        <P size={15} color={GREY}>
          {t(
            L(
              "Falcon is global from day one: any broker, any country. First users come from Turkey, where we have a network and rivals don't serve investors in their currency.",
              "Falcon ilk günden küresel: her aracı kurum, her ülke. İlk kullanıcılar, ağımızın olduğu ve rakiplerin yatırımcılara kendi para birimlerinde hizmet vermediği Türkiye'den geliyor.",
            ),
          )}
        </P>
      </Box>
    </>
  ),

  // 13. Business model
  (t) => (
    <>
      <Title>{t(L("Business model", "İş modeli"))}</Title>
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
      ].map(([label, text, note], i) => {
        const x = [72, 836][i];
        return (
          <div key={label.en}>
            <Panel x={x} y={192} w={692} h={408} />
            <Box x={x + 48} y={228} w={596} h={60}>
              <P size={14} bold color={GREY}>
                {t(label)}
              </P>
            </Box>
            <Box x={x + 48} y={300} w={596} h={168}>
              <P size={22} bold>
                {t(text)}
              </P>
            </Box>
            <Box x={x + 48} y={480} w={596} h={96}>
              <P size={15} color={GREY}>
                {t(note)}
              </P>
            </Box>
          </div>
        );
      })}
      <Box x={72} y={660} w={1456} h={96}>
        <P size={16} color={GREY}>
          {t(
            L(
              "Costs stay low because company analysis is shared across users: estimated about $4 per user per month at 1,000 users.",
              "Şirket analizi kullanıcılar arasında paylaşıldığı için maliyetler düşük kalır: 1.000 kullanıcıda kullanıcı başına aylık yaklaşık 4 $ olarak tahmin ediliyor.",
            ),
          )}
        </P>
      </Box>
    </>
  ),

  // 14. Where we are
  (t) => (
    <>
      <Title>{t(L("Where we are", "Neredeyiz"))}</Title>
      {(
        [
          [
            L("~85%", "~%85"),
            L(
              "Lower daily AI cost: about $46 a day on Dec 10, about $6 on Dec 19, while the product does more",
              "Daha düşük günlük yapay zeka maliyeti: 10 Aralık'ta günde yaklaşık 46 $, 19 Aralık'ta yaklaşık 6 $, ürün daha fazlasını yaparken",
            ),
            L("Anthropic Console", "Anthropic Console"),
          ],
          [
            L("Built", "Hazır"),
            L(
              "Portfolio import, Falcon AI with charts and backtests, the daily summary, the analyst office and Falcon Duo",
              "Portföy içe aktarma, grafikli ve geriye dönük testli Falcon AI, günlük özet, analist ofisi ve Falcon Duo",
            ),
            L("Working product, app.getfalcon.co", "Çalışan ürün, app.getfalcon.co"),
          ],
          [L("1", "1"), L("Person built all of it", "Kişi hepsini kurdu"), L("Solo founder, no employees", "Tek kurucu, çalışan yok")],
        ] as Txt[][]
      ).map(([value, text, source], i) => (
        <Stat key={value.en} x={COL3[i]} y={192} textY={330} sourceY={492} value={t(value)} text={t(text)} source={t(source)} />
      ))}
      <Box x={72} y={672} w={1456} h={72}>
        <P size={16} color={GREY}>
          {t(L("Next: first users, feedback from working analysts, then paid plans.", "Sırada: ilk kullanıcılar, çalışan analistlerden geri bildirim, sonra ücretli planlar."))}
        </P>
      </Box>
    </>
  ),

  // 15. Team
  (t) => (
    <>
      <Title>{t(L("Team", "Ekip"))}</Title>
      <Shot x={72} y={192} w={288} h={288} label={t(L("Photo", "Fotoğraf"))} />
      <Box x={420} y={192} w={960} h={72}>
        <P size={26} bold>
          Kuzey Kovalak
        </P>
      </Box>
      <Box x={420} y={270} w={960} h={60}>
        <P size={17} color={GREY}>
          {t(L("Founder, 16. Solo founder, no employees yet.", "Kurucu, 16 yaşında. Tek kurucu, henüz çalışan yok."))}
        </P>
      </Box>
      <Bullets
        x={420}
        y={348}
        w={1108}
        after={8}
        items={[
          t(L("Building software and projects since age 8.", "8 yaşından beri yazılım ve projeler geliştiriyor.")),
          t(
            L(
              "Made games played more than 100 million times, and sold his game studio to Rivrs (France, with offices in France and Vietnam) in early 2026.",
              "100 milyondan fazla oynanan oyunlar yaptı ve oyun stüdyosunu 2026 başında Rivrs'a sattı (Fransa, ofisleri Fransa ve Vietnam'da).",
            ),
          ),
          t(L("Built Falcon's product, data pipelines and agent system alone.", "Falcon'un ürününü, veri altyapısını ve ajan sistemini tek başına kurdu.")),
          t(
            L(
              "Ships fast: setup flow, first message, Falcon Duo and the analyst office in one week.",
              "Hızlı teslim eder: kurulum akışı, ilk mesaj, Falcon Duo ve analist ofisi tek haftada.",
            ),
          ),
        ]}
      />
      <Box x={72} y={684} w={1456} h={72}>
        <P size={16} color={GREY}>
          {t(L("First hire with the round: a part-time analyst to check what Falcon writes.", "Turla ilk işe alım: Falcon'un yazdıklarını kontrol edecek yarı zamanlı bir analist."))}
        </P>
      </Box>
    </>
  ),

  // 16. The ask
  (t) => (
    <>
      <Title>{t(L("The ask", "Yatırım talebi"))}</Title>
      <Box x={72} y={174} w={1456} h={108}>
        <P size={30} bold>
          {t(L("[amount] for [equity % or SAFE terms]", "[hisse % veya SAFE koşulları] karşılığında [tutar]"))}
        </P>
      </Box>
      <Table
        x={72}
        y={312}
        cols={[504, 168]}
        rowHeight={66}
        size={15}
        head={[t(L("Use of funds", "Fonların kullanımı")), t(L("Share", "Pay"))]}
        rows={[
          L("AI and infrastructure", "Yapay zeka ve altyapı"),
          L("Data licenses", "Veri lisansları"),
          L("Part-time analyst", "Yarı zamanlı analist"),
          L("Marketing and first users", "Pazarlama ve ilk kullanıcılar"),
          L("Company setup and legal", "Şirket kuruluşu ve hukuk"),
        ].map((row) => [t(row), "[%]"])}
      />
      <Box x={840} y={312} w={688} h={60}>
        <P size={18} bold>
          {t(L("12-month milestones", "12 aylık hedefler"))}
        </P>
      </Box>
      <Bullets
        x={840}
        y={384}
        w={688}
        after={8}
        items={[
          t(L("[number] paying users", "[sayı] ödeme yapan kullanıcı")),
          t(L("Morning notes and alerts live for every user", "Sabah notları ve uyarılar her kullanıcı için yayında")),
          t(L("Custom agents and Falcon Duo live", "Özel ajanlar ve Falcon Duo yayında")),
          t(L("First broker pilot", "İlk aracı kurum pilotu")),
        ]}
      />
    </>
  ),

  // 17. Close
  (t) => <TitlePage lines={[t(TAGLINE), "getfalcon.co   hello@getfalcon.co"]} />,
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

export default function Deck({ language, reduce }: { language: Language; reduce: boolean }) {
  const [index, setIndex] = useState(0);
  /** The viewport in design units: scale fits the 1600 x 900 box, width and height fill the rest. */
  const [view, setView] = useState({ scale: 0, width: W, height: H });
  const [fullScreen, setFullScreen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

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
  const { scale, width, height } = view;

  return (
    <motion.div
      ref={rootRef}
      lang={language}
      className="fixed inset-0 z-10 cursor-default select-none overflow-hidden"
      style={{ background: WHITE, fontFamily: FONT, color: INK }}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1, transition: { duration: reduce ? 0.2 : 0.6, ease: EASE } }}
      onClick={() => go(1)}
    >
      <AnimatePresence initial={false}>
        <motion.section
          key={index}
          aria-roledescription="slide"
          aria-label={`${PAGE[language]} ${index + 1} / ${SLIDES.length}`}
          className="absolute inset-0"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1, transition: { duration: reduce ? 0.15 : 0.35, ease: EASE } }}
          exit={{ opacity: 0, transition: { duration: reduce ? 0.1 : 0.25, ease: EASE } }}
        >
          {scale > 0 ? (
            <div className="absolute left-0 top-0 origin-top-left" style={{ width, height, transform: `scale(${scale})` }}>
              <div className="absolute" style={{ left: (width - W) / 2, top: (height - H) / 2, width: W, height: H }}>
                {SLIDES[index](t)}
              </div>
            </div>
          ) : null}
        </motion.section>
      </AnimatePresence>

      {/* The page badge, as the deck viewer shows it: small, dark, bottom right. */}
      {scale > 0 ? (
        <div className="pointer-events-none absolute left-0 top-0 origin-top-left" style={{ width, height, transform: `scale(${scale})` }}>
          <p className="absolute bottom-[26px] right-[24px] rounded-[6px] bg-[#333333] px-[13px] py-[8px] font-sans text-[19px] font-semibold leading-[24px] tabular-nums text-white">
            {PAGE[language]} {index + 1} / {SLIDES.length}
          </p>
        </div>
      ) : null}

      <button
        type="button"
        aria-label={FULL_SCREEN[language][fullScreen ? 1 : 0]}
        onClick={(e) => {
          e.stopPropagation();
          toggleFullScreen();
        }}
        className="absolute bottom-3 left-3 z-10 flex h-8 w-8 items-center justify-center rounded-md text-[#8C8C8C] opacity-40 outline-none transition-opacity hover:opacity-100 focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-black/30"
      >
        {fullScreen ? <Minimize2 className="h-4 w-4" aria-hidden /> : <Maximize2 className="h-4 w-4" aria-hidden />}
      </button>
    </motion.div>
  );
}
