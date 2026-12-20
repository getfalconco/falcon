// Run: cd packages/engine && node --import tsx --test ../../apps/web/lib/markets/alerts.test.ts
// Pure checks of the Markets page's alert card rules; nothing leaves the machine.
import assert from "node:assert/strict";
import { test } from "node:test";
import { ALERT_THRESHOLDS, pickAlert, type AlertInput } from "./alerts";

const base: AlertInput = {
  today: "2026-12-22",
  tomorrow: "2026-12-23",
  main: "SPX",
  mainLabel: "S&P 500",
  holdings: [],
  earnings: [],
  macro: [],
  indexChangePct: null,
};
const with_ = (p: Partial<AlertInput>): AlertInput => ({ ...base, ...p });

test("a normal day: no card", () => {
  assert.equal(pickAlert(base), null);
  assert.equal(
    pickAlert(with_({ holdings: [{ ticker: "AAPL", changePct: 1.2 }], indexChangePct: -0.4, macro: [{ title: "Jobless claims", date: "2026-12-22", time: "8:30 AM ET" }] })),
    null,
  );
});

test("rule 1: a holding past the threshold, the biggest move wins; the threshold itself does not fire", () => {
  const a = pickAlert(with_({ holdings: [{ ticker: "AAPL", changePct: 5.4 }, { ticker: "THYAO.IS", changePct: -6.2 }, { ticker: "MSFT", changePct: null }] }));
  assert.equal(a?.kind, "holding-move");
  assert.equal(a?.ticker, "THYAO.IS");
  assert.equal(a?.title, "THYAO in your portfolio fell 6.2% today");
  assert.equal(a?.id, "holding-move:THYAO.IS:2026-12-22");
  assert.equal(pickAlert(with_({ holdings: [{ ticker: "AAPL", changePct: ALERT_THRESHOLDS.holdingMovePct }] })), null);
});

test("rule 2: earnings today before tomorrow, with the time", () => {
  const a = pickAlert(
    with_({
      earnings: [
        { ticker: "NKE", date: "2026-12-23", time: "AMC" },
        { ticker: "MU", date: "2026-12-22", time: "AMC" },
      ],
    }),
  );
  assert.equal(a?.title, "MU reports earnings today after the close");
  const b = pickAlert(with_({ earnings: [{ ticker: "NKE", date: "2026-12-23", time: "BMO" }] }));
  assert.equal(b?.title, "NKE reports earnings tomorrow before the open");
  assert.equal(pickAlert(with_({ earnings: [{ ticker: "NKE", date: "2026-12-26", time: null }] })), null);
});

test("rule 3: rate decisions and inflation prints today only", () => {
  const a = pickAlert(with_({ macro: [{ title: "PCE inflation", date: "2026-12-22", time: "8:30 AM ET" }] }));
  assert.equal(a?.kind, "macro");
  assert.equal(a?.title, "PCE inflation today at 8:30 AM ET");
  assert.equal(pickAlert(with_({ macro: [{ title: "FOMC rate decision", date: "2026-12-23", time: null }] })), null);
  assert.equal(pickAlert(with_({ macro: [{ title: "FOMC rate decision", date: "2026-12-22", time: "2:00 PM ET" }] }))?.kind, "macro");
});

test("rule 4: the main market past 2% either way, not at it", () => {
  assert.equal(pickAlert(with_({ indexChangePct: -2.6 }))?.title, "S&P 500 is down 2.6% today");
  assert.equal(pickAlert(with_({ indexChangePct: 3.1 }))?.title, "S&P 500 is up 3.1% today");
  assert.equal(pickAlert(with_({ indexChangePct: ALERT_THRESHOLDS.indexMovePct })), null);
});

test("order: the first rule in the list wins when several hold", () => {
  const all = with_({
    holdings: [{ ticker: "NVDA", changePct: 7 }],
    earnings: [{ ticker: "MU", date: "2026-12-22", time: "AMC" }],
    macro: [{ title: "CPI", date: "2026-12-22", time: "8:30 AM ET" }],
    indexChangePct: -3,
  });
  assert.equal(pickAlert(all)?.kind, "holding-move");
  assert.equal(pickAlert({ ...all, holdings: [] })?.kind, "earnings");
  assert.equal(pickAlert({ ...all, holdings: [], earnings: [] })?.kind, "macro");
  assert.equal(pickAlert({ ...all, holdings: [], earnings: [], macro: [] })?.kind, "index-move");
});

test("closed for today: that card stays away; one card at most", () => {
  const input = with_({ holdings: [{ ticker: "NVDA", changePct: 7 }], indexChangePct: -3 });
  const first = pickAlert(input)!;
  const next = pickAlert(input, new Set([first.id]));
  assert.equal(next?.kind, "index-move");
  assert.equal(pickAlert(input, new Set([first.id, next!.id])), null);
  // Tomorrow is a new id: the card can come back.
  assert.notEqual(pickAlert({ ...input, today: "2026-12-23", tomorrow: "2026-12-24" })!.id, first.id);
});
