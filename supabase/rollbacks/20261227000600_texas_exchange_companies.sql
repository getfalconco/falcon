-- Undoes supabase/migrations/20261227000600_texas_exchange_companies.sql: the ten companies and all of their prices go.
-- Stops without a change once an event or a forecast names one of them: a sealed forecast cannot be deleted. Take the
-- exchange out of the code instead then, and the daily list closes their tickers by itself.

begin;

delete from falcon.prices where cik in (3197, 28917, 39263, 315709, 1077428, 1276187, 1516912, 1522727, 1552275, 2089661);
delete from falcon.companies where cik in (3197, 28917, 39263, 315709, 1077428, 1276187, 1516912, 1522727, 1552275, 2089661);

commit;
