"use client";

// First: the order of all styles.
import "./styles";
import { usePathname } from "next/navigation";
import { useEffect, type CSSProperties } from "react";
import account from "../account/account.module.css";
import FalconMark from "./FalconMark";
import { useGoing } from "./Going";
import styles from "./Shapes.module.css";
import { useAccount } from "./SignOut";
import app from "./app.module.css";
import card from "./card/card.module.css";
import company from "./company/company.module.css";
import { heightOf, useSetting } from "./company/setting";
import data from "./data/data.module.css";
import decisions from "./decisions/decisions.module.css";
import overview from "./overview.module.css";
import shared from "./portfolio.module.css";
import workflows from "./workflows/workflows.module.css";

const several = (n: number) => Array.from({ length: n }, (_, i) => i);

/** One line of text or one button that is still to come. */
const Bar = ({ width, height = 12 }: { width: number | string; height?: number }) => <span className={styles.bar} style={{ width, height }} />;

const Rows = ({ count }: { count: number }) => (
  <div className={`${shared.tableBox} ${styles.rows}`}>
    <div />
    {several(count).map((i) => (
      <div key={i}>
        <Bar width={54} />
        <Bar width={`${[34, 46, 28, 40][i % 4]}%`} />
        <Bar width={72} />
      </div>
    ))}
  </div>
);

const Listed = ({ rows }: { rows: number }) => (
  <section className={`${shared.positions} ${data.section}`}>
    <div className={shared.positionsHead}>
      <Bar width={rows < 5 ? 90 : 260} height={25} />
      {rows > 4 && (
        <div className={`${data.fields} ${styles.fields}`}>
          <Bar width={206} height={25} />
          <Bar width={156} height={25} />
          <Bar width={140} height={25} />
          <Bar width={80} height={25} />
        </div>
      )}
    </div>
    <Rows count={rows} />
  </section>
);

const Portfolio = () => (
  <div className={overview.page}>
    <section className={`${overview.panel} ${overview.main}`}>
      <div className={overview.top}>
        <div>
          <h1>Portfolio</h1>
          <p className={overview.value}>
            <Bar width={250} height={40} />
          </p>
          <p className={overview.summary}>
            <Bar width={210} height={14} />
          </p>
        </div>
        <p className={`${overview.said} ${styles.said}`}>
          <Bar width="88%" height={18} />
          <Bar width="52%" height={18} />
        </p>
      </div>
      <div className={styles.chart} />
    </section>
    <div className={`${card.card} ${styles.card}`}>
      <div className={card.tabs}>
        <Bar width={90} height={16} />
        <Bar width={114} height={16} />
      </div>
      <p className={card.total}>
        <Bar width={186} height={30} />
      </p>
      <div className={card.picture}>
        <span />
      </div>
      <div className={card.tools}>
        <Bar width={68} height={32} />
        <Bar width={90} height={32} />
      </div>
      <div className={card.rows}>
        {several(4).map((i) => (
          <div key={i}>
            <Bar width={12} />
            <Bar width={[112, 146, 128, 100][i]} height={14} />
            <Bar width={62} height={14} />
          </div>
        ))}
      </div>
    </div>
  </div>
);

const Company = ({ ticker }: { ticker: string }) => {
  // Only for those who may see prices the page has them, and a chart.
  const { prices } = useAccount();
  const [{ technical, off }] = useSetting();
  const high = technical ? { "--more": `${heightOf(!off.includes("volume"), !off.includes("rsi")) - 380 + 28}px` } : undefined;
  return (
    <div className={`${overview.page} ${company.company}`}>
      <section className={`${overview.panel} ${company.first}`}>
        <div className={company.head}>
          <div>
            <h1>
              <span>{ticker}</span>
            </h1>
            <p>
              <Bar width={150} height={21} />
            </p>
          </div>
          <Bar width={prices ? 166 : 82} height={44} />
        </div>
        <div className={company.values}>
          {prices && (
            <div>
              <Bar width={210} height={79} />
              <Bar width={242} height={79} />
            </div>
          )}
          <p className={`${company.out} ${styles.out}`}>
            <Bar width="92%" height={18} />
            <Bar width="58%" height={18} />
          </p>
        </div>
        {prices && <div className={`${styles.chart} ${styles.stock}`} data-technical={technical || undefined} style={high as CSSProperties} />}
      </section>
      {prices && (
        <section className={`${overview.panel} ${company.forecast} ${styles.forecast}`}>
          <Bar width={152} height={21} />
          {several(6).map((i) => (
            <div key={i}>
              <Bar width={[38, 88, 48, 105, 93, 35][i]} />
              {several(4).map((k) => (
                <Bar key={k} width={46} />
              ))}
            </div>
          ))}
        </section>
      )}
      {/* The first one is open. Without prices there is one less. */}
      <section className={`${overview.panel} ${company.questions}`} aria-hidden>
        {several(prices ? 4 : 3).map((i) => (
          <div key={i} className={company.question}>
            <h2>
              <span>
                <Bar width={[115, 132, 196, 160][i]} height={16} />
              </span>
              <span>
                <Bar width={[222, 206, 260, 290][i]} height={14} />
              </span>
              <span className={company.picture}>
                <Bar width={170} height={36} />
              </span>
            </h2>
            {i === 0 && <div className={styles.columns} />}
          </div>
        ))}
      </section>
      {!prices && (
        <div className={`${overview.panel} ${company.questions} ${styles.fold}`}>
          <Bar width={186} height={16} />
        </div>
      )}
    </div>
  );
};

const Workflows = () => (
  <div className={workflows.listBody}>
    <div className={workflows.about}>
      <Bar width="min(520px, 80%)" />
    </div>
    <div className={workflows.items}>
      {several(3).map((i) => (
        <div key={i} className={`${workflows.item} ${styles.item}`}>
          <span className={workflows.preview} />
          <span>
            <Bar width={190} height={14} />
            <Bar width={130} />
          </span>
        </div>
      ))}
    </div>
  </div>
);

const Decisions = () => (
  <div className={decisions.page}>
    {several(3).map((i) => (
      <section key={i} className={`${decisions.card} ${styles.card}`}>
        <Bar width={220} height={16} />
        <Bar width="90%" />
        <Bar width="70%" />
        <Bar width="45%" />
      </section>
    ))}
  </div>
);

const Testers = () => (
  <section className={`${shared.positions} ${data.section} ${styles.card}`}>
    <Bar width={240} height={18} />
    <Rows count={4} />
  </section>
);

const Data = () => (
  <>
    <Listed rows={4} />
    <Listed rows={14} />
  </>
);

/** Every page of the app has its title and its shapes here. One without shapes of its own gets plain rows. */
const PAGES: Record<string, { name: string; body?: () => JSX.Element }> = {
  "/events": { name: "Events", body: () => <Listed rows={20} /> },
  "/workflows": { name: "Workflows", body: Workflows },
  "/decisions": { name: "Your decisions", body: Decisions },
  "/projection": { name: "Projection record", body: () => <Listed rows={4} /> },
  "/data": { name: "Data", body: Data },
  "/data/testers": { name: "Testers", body: Testers },
};

/**
 * The page at `path`, or at the address that is open, while it is still being made: grey shapes where its parts will
 * stand. Its own styles hold them, so nothing moves when it comes.
 */
export default function Shapes({ path }: { path?: string }) {
  const open = usePathname();
  const { arrive } = useGoing();
  // It goes away when the page is there.
  useEffect(() => arrive, [arrive]);

  const at = path ?? (open.replace(/^\/app(?=\/|$)/, "") || "/");
  const ticker = /^\/company\/([\w.-]{1,20})$/.exec(at)?.[1].toUpperCase();
  const { name, body: Body = () => <Listed rows={10} /> } = at === "/" ? { name: "Portfolio" } : at === "/account" ? { name: "Your account" } : (PAGES[at] ?? { name: ticker ?? "" });
  const status = (
    <p role="status" className={shared.announced}>
      Loading {name}
    </p>
  );
  if (at === "/")
    return (
      <main className={`${overview.canvas} ${styles.shapes}`} data-loading>
        {status}
        <Portfolio />
      </main>
    );
  if (ticker)
    return (
      <main className={`${overview.canvas} ${styles.shapes}`} data-loading>
        {status}
        <Company ticker={ticker} />
      </main>
    );
  if (at === "/account")
    return (
      <main className={`${app.canvas} ${styles.shapes}`} data-loading>
        {status}
        <div className={`${account.card} ${styles.card}`}>
          <FalconMark />
          <h1 className={account.title}>{name}</h1>
          <Bar width="80%" />
          <Bar width="60%" />
          <Bar width="100%" height={38} />
          <Bar width="100%" height={38} />
        </div>
      </main>
    );
  return (
    <main className={`${app.canvas} ${styles.shapes}`} data-loading>
      {status}
      <div className={shared.head}>
        <h1>{name || <Bar width={120} height={16} />}</h1>
      </div>
      <div className={`${shared.body} ${styles.body}`}>
        <Body />
      </div>
    </main>
  );
}
