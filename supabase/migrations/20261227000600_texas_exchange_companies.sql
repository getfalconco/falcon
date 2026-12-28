-- Ten companies that moved to the Texas Stock Exchange in autumn 2026 (SEC writes "TXSE"), which the company list left
-- out until now. Energy Transfer, Sunoco and Dillard's get their prices from the old table, which has all 625 sessions.
-- The other seven have no price here yet: those have to be bought.
-- To be applied before the first prices of 28 December, together with the code that accepts the exchange: a job without
-- that code takes the tickers away again, and gives them back once it has it.
-- To undo: supabase/rollbacks/20261227000600_texas_exchange_companies.sql

begin;

-- As the daily list writes them. Texas Capital was TCBI until 6 November 2026 and is TXCP since 9 November.
insert into falcon.companies (cik, name, ticker, symbols, sic, sector, size_group, market_cap_usd_bn, size_as_of, ticker_history) values
  (3197, 'CECO ENVIRONMENTAL CORP', 'CECO', '{CECO}', 3564, 'Industrials', 'mid', 3.8, '2026-12-27', '[{"ticker":"CECO","from":null,"to":null}]'),
  (28917, 'DILLARD''S, INC.', 'DDS', '{DDS,DDT}', 5311, 'Consumer Discretionary', 'mid', 9, '2026-12-06', '[{"ticker":"DDS","from":null,"to":null}]'),
  (39263, 'CULLEN/FROST BANKERS, INC.', 'CFR', '{CFR,CFR-PB}', 6021, 'Financials', 'mid', 8.1, '2026-12-27', '[{"ticker":"CFR","from":null,"to":null}]'),
  (315709, 'INTERNATIONAL BANCSHARES CORP', 'IBOC', '{IBOC}', 6022, 'Financials', 'mid', 3.6, '2026-12-27', '[{"ticker":"IBOC","from":null,"to":null}]'),
  (1077428, 'TEXAS CAPITAL BANCSHARES INC/TX', 'TXCP', '{TXCP,TXCP-PB}', 6022, 'Financials', 'mid', 3.6, '2026-12-27', '[{"ticker":"TCBI","from":null,"to":"2026-11-09"},{"ticker":"TXCP","from":"2026-11-09","to":null}]'),
  (1276187, 'Energy Transfer LP', 'ET', '{ET,ET-PI}', 4922, 'Utilities', 'large', 66.2, '2026-12-06', '[{"ticker":"ET","from":null,"to":null}]'),
  (1516912, 'Origin Bancorp, Inc.', 'OBK', '{OBK}', 6022, 'Financials', 'small', 1.4, '2026-12-27', '[{"ticker":"OBK","from":null,"to":null}]'),
  (1522727, 'USA Compression Partners, LP', 'USAC', '{USAC}', 4922, 'Utilities', 'mid', 3.7, '2026-12-27', '[{"ticker":"USAC","from":null,"to":null}]'),
  (1552275, 'Sunoco LP', 'SUN', '{SUN}', 2911, 'Energy', 'large', 12.2, '2026-12-06', '[{"ticker":"SUN","from":null,"to":null}]'),
  (2089661, 'SunocoCorp LLC', 'SUNC', '{SUNC}', 2911, 'Energy', 'mid', 3.4, '2026-12-27', '[{"ticker":"SUNC","from":null,"to":null}]')
on conflict (cik) do nothing;

-- The old table has no split of the three, and their prices have no jump over 20%.
insert into falcon.prices (cik, date, open, high, low, close, volume)
select c.cik, p.date, p.open, p.high, p.low, p.close, p.volume
from public.prices_daily p join (values ('ET', 1276187), ('SUN', 1552275), ('DDS', 28917)) c (ticker, cik) on c.ticker = p.ticker
where p.date between '2024-07-01' and '2026-12-24'
on conflict do nothing;

commit;
