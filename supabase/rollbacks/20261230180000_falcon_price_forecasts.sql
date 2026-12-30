-- Undoes supabase/migrations/20261230180000_falcon_price_forecasts.sql. Deletes the forecasts and what came of them, which
-- cannot be made again with their old times: copy falcon.price_forecasts and falcon.price_forecast_results first. The
-- weekly locks stay in falcon.locks, where nothing can be deleted without breaking the chain; without their rows they
-- only say that there was a week. Nothing else that was there before is touched.

begin;

drop function if exists falcon.price_forecast_record(), falcon.verify_price_forecasts(), falcon.lock_price_forecasts(date, jsonb, jsonb), falcon.price_forecast_key(date, text, text), falcon.price_forecast_now();
drop table if exists falcon.price_forecast_runs;
drop table if exists falcon.price_forecast_results;
drop function if exists falcon.price_forecast_text(falcon.price_forecasts);
drop table if exists falcon.price_forecasts;

commit;
