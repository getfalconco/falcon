-- Undoes supabase/migrations/20261230190000_falcon_ai_forecasts.sql. Deletes the AI's forecasts, what was asked, what came of
-- them and what they cost, none of which can be made again: copy the tables first. The locks stay in falcon.locks, where
-- nothing can be deleted without breaking the chain. Nothing else that was there before is touched.

begin;

drop function if exists falcon.ai_forecast_ciks(), falcon.ai_forecast_record(), falcon.verify_ai_forecasts(), falcon.save_ai_forecast(jsonb, text), falcon.reserve_ai_spend(double precision, double precision, text), falcon.ai_spent(), falcon.ai_forecast_now();
drop table if exists falcon.ai_forecast_owner, falcon.ai_spend_settled, falcon.ai_spend, falcon.ai_forecast_results;
drop function if exists falcon.ai_forecast_text(falcon.ai_forecasts);
drop table if exists falcon.ai_forecasts, falcon.ai_forecast_requests;

commit;
