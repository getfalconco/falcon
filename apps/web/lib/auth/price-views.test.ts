import assert from "node:assert/strict";
import { test } from "node:test";
import { maySeeForecast, maySeePrices } from "./price-views";

const user = (email: string, verified = true) => ({ id: "id-1", email, verified });
const env = { ADMIN_EMAILS: "owner@example.com", FALCON_TESTERS: "a@example.com" };

test("only the owner, for every value but one", () => {
  for (const FALCON_PRICE_VIEWS of [undefined, "", "owner", "tester", "testers,", "all", "on", "true"]) {
    assert.ok(maySeePrices(user("owner@example.com"), { ...env, FALCON_PRICE_VIEWS }), String(FALCON_PRICE_VIEWS));
    for (const email of ["a@example.com", "x@example.com", ""]) assert.ok(!maySeePrices(user(email), { ...env, FALCON_PRICE_VIEWS }), `${email} ${FALCON_PRICE_VIEWS}`);
  }
});

test("testers: everybody who is let in, and nobody else", () => {
  for (const FALCON_PRICE_VIEWS of ["testers", " Testers "]) {
    for (const email of ["owner@example.com", "a@example.com"]) assert.ok(maySeePrices(user(email), { ...env, FALCON_PRICE_VIEWS }), email);
    assert.ok(!maySeePrices(user("x@example.com"), { ...env, FALCON_PRICE_VIEWS }));
    assert.ok(!maySeePrices(user("a@example.com", false), { ...env, FALCON_PRICE_VIEWS }));
  }
});

test("the forecast: only the owner until its own setting says otherwise, and never without the right to see prices", () => {
  const sees = (email: string, more: Record<string, string>) => maySeeForecast(user(email), { ...env, ...more });
  for (const FALCON_FORECAST_VIEWS of ["", "owner", "all", "testers,"]) {
    assert.ok(sees("owner@example.com", { FALCON_FORECAST_VIEWS }));
    assert.ok(!sees("a@example.com", { FALCON_FORECAST_VIEWS, FALCON_PRICE_VIEWS: "testers" }), FALCON_FORECAST_VIEWS);
  }
  assert.ok(!sees("a@example.com", { FALCON_FORECAST_VIEWS: "testers" }), "without prices");
  assert.ok(sees("a@example.com", { FALCON_FORECAST_VIEWS: "Testers", FALCON_PRICE_VIEWS: "testers" }));
  assert.ok(!sees("x@example.com", { FALCON_FORECAST_VIEWS: "testers", FALCON_PRICE_VIEWS: "testers" }));
});
