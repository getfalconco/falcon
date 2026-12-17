"use client";

import type { FundView } from "@/lib/fund/server";
import { Card, Empty, Label, Prose, Section, Signed, Tag } from "./ui";
import { MONO, money, nyDateTime, pct, price, signedPct, tidyMoney } from "./format";

/** Mirrors the fill model: bid and ask count only when they bracket the last price and the spread is at most 100 bps. */
function usableQuote(t: FundView["trades"][number]): boolean {
  if (!t.bid || !t.ask || t.ask < t.bid) return false;
  const mid = (t.bid + t.ask) / 2;
  return ((t.ask - t.bid) / mid) * 1e4 <= 100 && t.bid <= t.quotePrice * 1.0005 && t.ask >= t.quotePrice * 0.9995;
}

export default function Portfolio({ view }: { view: FundView }) {
  const p = view.performance;
  const nav = p.marked || p.nav;
  const proposals = view.docs.filter((d) => d.kind === "proposal");
  const recent = [...proposals].reverse().slice(0, 12);
  // Compliance flags kept beside the trades they concern (the trades themselves never change).
  const flags = new Map(view.docs.filter((d) => d.kind === "compliance_record" && d.body.flag === "bad_quote").map((d) => [String(d.body.tradeId), d]));
  return (
    <Section
      id="portfolio"
      label="Portfolio"
      title="What the fund owns"
      intro={<p>Positions are rebuilt from the trade record and marked at the latest price on record: the last fill or the last close. The fund is valued officially once a day at the close.</p>}
    >
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {[
          ["Value, marked", money(nav)],
          ["Cash", `${money(p.cash)} (${pct(nav ? p.cash / nav : 1)})`],
          ["Gross exposure", pct(nav ? p.gross / nav : 0)],
          ["Net exposure", pct(nav ? p.net / nav : 0)],
        ].map(([k, v]) => (
          <Card key={k} className="p-4">
            <Label>{k}</Label>
            <p className="mt-2 text-[22px] tabular-nums text-[#111]">{v}</p>
          </Card>
        ))}
      </div>

      <div className="mt-6 grid gap-6 xl:grid-cols-[2fr_1fr]">
        <Card className="overflow-x-auto">
          <table className="w-full min-w-[600px] text-left text-[13px]">
            <caption className="sr-only">Open positions</caption>
            <thead className="border-b border-[#ececec] text-[11px] uppercase tracking-[0.06em] text-[#9a9a9a]" style={{ fontFamily: MONO }}>
              <tr>
                <th className="px-4 py-3 font-normal">Ticker</th>
                <th className="px-4 py-3 font-normal">Side</th>
                <th className="px-4 py-3 text-right font-normal">Shares</th>
                <th className="px-4 py-3 text-right font-normal">Avg cost</th>
                <th className="px-4 py-3 text-right font-normal">Price</th>
                <th className="px-4 py-3 text-right font-normal">Weight</th>
                <th className="px-4 py-3 text-right font-normal">P&amp;L</th>
              </tr>
            </thead>
            <tbody>
              {view.positions.length ? (
                view.positions.map((x) => (
                  <tr key={x.ticker} className="border-b border-[#f4f4f4] last:border-0">
                    <td className="px-4 py-3 font-medium text-[#111]">
                      {x.ticker}
                      <span className="block text-[11px] font-normal text-[#9a9a9a]">{x.sector ?? "Sector unknown"}</span>
                    </td>
                    <td className="px-4 py-3">{x.shares > 0 ? <Tag tone="good">long</Tag> : <Tag tone="bad">short</Tag>}</td>
                    <td className="px-4 py-3 text-right tabular-nums">{Math.abs(x.shares).toLocaleString("en-US")}</td>
                    <td className="px-4 py-3 text-right tabular-nums">{price(x.avgCost)}</td>
                    <td className="px-4 py-3 text-right tabular-nums" title={x.priceAt ? `${x.priceSource}, ${nyDateTime(x.priceAt)} New York` : undefined}>
                      {price(x.price)}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums">{pct(x.weight, 2)}</td>
                    <td className="px-4 py-3 text-right tabular-nums">
                      <Signed value={x.unrealized}>
                        {money(x.unrealized)} <span className="text-[11px]">({signedPct(x.unrealizedPct)})</span>
                      </Signed>
                    </td>
                  </tr>
                ))
              ) : (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center text-[#8a8a8a]">
                    No open positions. The fund is all cash.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </Card>
        <Card className="p-4">
          <Label>Exposure by sector</Label>
          {view.sectors.length ? (
            <ul className="mt-4 space-y-3">
              {view.sectors.map((s) => (
                <li key={s.sector}>
                  <div className="flex justify-between text-[13px]">
                    <span className="text-[#333]">{s.sector}</span>
                    <span className="tabular-nums text-[#555]">{pct(s.long - s.short, 1)}</span>
                  </div>
                  <div className="mt-1 flex h-1.5 overflow-hidden rounded-full bg-[#f0f0f0]">
                    <span className="bg-[#2f9e5b]" style={{ width: `${Math.min(100, (s.long / Math.max(view.fund.limits?.maxSectorPct ?? 0.25, 0.01)) * 100)}%` }} />
                    <span className="bg-[#c4493a]" style={{ width: `${Math.min(100, (s.short / Math.max(view.fund.limits?.maxSectorPct ?? 0.25, 0.01)) * 100)}%` }} />
                  </div>
                </li>
              ))}
              <li className="text-[11px] text-[#9a9a9a]">Bars are scaled to the {pct(view.fund.limits?.maxSectorPct ?? 0.25, 0)} sector limit.</li>
            </ul>
          ) : (
            <p className="mt-3 text-[13px] text-[#8a8a8a]">No exposure yet.</p>
          )}
        </Card>
      </div>

      <div className="mt-10">
        <Label>Trade blotter</Label>
        {view.trades.length ? (
          <Card className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[820px] text-left text-[13px]">
              <caption className="sr-only">Every paper trade with its quote and costs</caption>
              <thead className="border-b border-[#ececec] text-[11px] uppercase tracking-[0.06em] text-[#9a9a9a]" style={{ fontFamily: MONO }}>
                <tr>
                  <th className="px-4 py-3 font-normal">Time (New York)</th>
                  <th className="px-4 py-3 font-normal">Order</th>
                  <th className="px-4 py-3 text-right font-normal">Quote</th>
                  <th className="px-4 py-3 text-right font-normal">Bid / ask</th>
                  <th className="px-4 py-3 text-right font-normal">Fill</th>
                  <th className="px-4 py-3 text-right font-normal">Cost</th>
                  <th className="px-4 py-3 text-right font-normal">Commission</th>
                  <th className="px-4 py-3 text-right font-normal">Notional</th>
                </tr>
              </thead>
              <tbody>
                {[...view.trades].reverse().map((t) => (
                  <tr key={t.id} className="border-b border-[#f4f4f4] last:border-0">
                    <td className="px-4 py-3 tabular-nums">{nyDateTime(t.at)}</td>
                    <td className="px-4 py-3 font-medium">
                      {t.side} {t.shares.toLocaleString("en-US")} {t.ticker}
                      {flags.has(t.id) ? (
                        <a href={`#doc-${flags.get(t.id)!.id}`} className="mt-1 block" title={String(flags.get(t.id)!.body.reason)}>
                          <Tag tone="bad">filled on a bad quote</Tag>
                        </a>
                      ) : null}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums" title={`${t.quoteSource}, ${nyDateTime(t.quoteAt)}`}>
                      {price(t.quotePrice)}
                      <span className="block text-[11px] text-[#9a9a9a]">{nyDateTime(t.quoteAt)}</span>
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums text-[#8a8a8a]">
                      {usableQuote(t) ? `${price(t.bid!)} / ${price(t.ask!)}` : <span title={t.bid && t.ask ? `Quoted ${price(t.bid)} / ${price(t.ask)}, which does not bracket the last price; filled from the last price instead` : "No bid or ask in the quote"}>not used</span>}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums">{money(t.fillPrice, 2)}</td>
                    <td className="px-4 py-3 text-right tabular-nums">{t.slippageBps.toFixed(1)} bps</td>
                    <td className="px-4 py-3 text-right tabular-nums">{money(t.commission, 2)}</td>
                    <td className="px-4 py-3 text-right tabular-nums">{money(t.notional)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        ) : (
          <div className="mt-4">
            <Empty>No trades yet.</Empty>
          </div>
        )}
      </div>

      <div className="mt-10">
        <Label>Recent proposals and what happened to them</Label>
        {recent.length ? (
          <ul className="mt-4 grid gap-3 md:grid-cols-2">
            {recent.map((d) => {
              const b = d.body as Record<string, unknown> & { status: string; risk?: { reason: string }; compliance?: { reasons: string[] }; execution?: { note: string }; clampNote?: string | null };
              const tone = b.status === "executed" ? "good" : ["rejected", "halted", "expired"].includes(b.status) ? "bad" : b.status === "deferred" ? "warn" : "neutral";
              return (
                <li key={d.id} id={`doc-${d.id}`} className="scroll-mt-28">
                  <Card className="h-full p-4">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[14px] font-medium text-[#111]">{tidyMoney(d.title)}</span>
                      <Tag tone={tone}>{b.status}</Tag>
                    </div>
                    <p className="mt-1 text-[11px] text-[#9a9a9a]" style={{ fontFamily: MONO }}>
                      {nyDateTime(d.at)}
                      {b.wake ? ", news wake-up" : ""}
                    </p>
                    <Prose text={d.summary} className="mt-2 text-[13px] leading-snug text-[#444]" />
                    <dl className="mt-3 space-y-1 text-[12px] text-[#555]">
                      {b.clampNote ? (
                        <div>
                          <dt className="inline font-medium">Code: </dt>
                          <dd className="inline">{b.clampNote}</dd>
                        </div>
                      ) : null}
                      {b.risk ? (
                        <div>
                          <dt className="inline font-medium">Risk: </dt>
                          <dd className="inline">{tidyMoney(b.risk.reason)}</dd>
                        </div>
                      ) : null}
                      {b.compliance?.reasons?.length ? (
                        <div>
                          <dt className="inline font-medium">Compliance: </dt>
                          <dd className="inline">{tidyMoney(b.compliance.reasons.join(" "))}</dd>
                        </div>
                      ) : null}
                      {b.execution ? (
                        <div>
                          <dt className="inline font-medium">Trading: </dt>
                          <dd className="inline">{tidyMoney(b.execution.note)}</dd>
                        </div>
                      ) : null}
                    </dl>
                  </Card>
                </li>
              );
            })}
          </ul>
        ) : (
          <div className="mt-4">
            <Empty>No proposals yet.</Empty>
          </div>
        )}
      </div>
    </Section>
  );
}
