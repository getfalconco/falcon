-- Undoes supabase/not-run/close_old_tables.sql: gives anon and authenticated back exactly the rights they had on 29 December 2026,
-- written from the database's own catalog. Row level security was already on for every one of these tables, so it stays on; no policy was changed.

begin;
set local lock_timeout = '5s';

-- Tables and views.
grant delete, insert, maintain, references, select, trigger, truncate, update on table
  public.desk_memory, public.desk_sessions, public.graph_edges, public.internship_applications, public.internship_cycles,
  public.internship_intern_tasks, public.internship_interns, public.internship_interview_slots, public.internship_interviews,
  public.internship_submissions, public.internship_task_docs, public.onboarding_responses, public.sightings_cards
to anon;

grant delete, insert, maintain, references, select, trigger, truncate, update on table
  public.desk_memory, public.desk_sessions, public.graph_edges, public.internship_applications, public.internship_cycles,
  public.internship_intern_tasks, public.internship_interns, public.internship_interview_slots, public.internship_interviews,
  public.internship_submissions, public.internship_task_docs, public.onboarding_responses, public.sightings_cards
to authenticated;

grant select on table
  public.feed_items, public.historical_events, public.office_docs, public.office_jobs, public.office_runs, public.twin_books, public.twin_trades,
  public.user_theses, public.watch_rules
to authenticated;

grant maintain, references, select, trigger on table
  public.portfolio_accounts, public.portfolio_holdings_history, public.portfolio_positions
to authenticated;

-- The counters behind their ids.
grant select, update, usage on sequence
  public.admin_audit_log_id_seq, public.chokepoint_ais_runs_id_seq, public.historical_events_id_seq, public.kestrel_alerts_id_seq,
  public.kestrel_deviations_id_seq, public.kestrel_freeze_checks_id_seq, public.kestrel_status_events_id_seq, public.news_candidate_link_flags_id_seq,
  public.news_candidate_links_id_seq, public.news_claim_scores_id_seq, public.news_claims_id_seq, public.news_classifications_id_seq,
  public.news_classify_runs_id_seq, public.news_link_history_id_seq, public.news_link_promotions_id_seq, public.news_process_batches_id_seq,
  public.news_processing_id_seq, public.office_config_history_id_seq, public.options_spend_id_seq, public.prices_daily_quarantine_id_seq,
  public.ripple_forecasts_id_seq, public.ripple_outcomes_id_seq, public.system_errors_id_seq, public.today_briefs_id_seq
to anon;

grant select, update, usage on sequence
  public.admin_audit_log_id_seq, public.chokepoint_ais_runs_id_seq, public.historical_events_id_seq, public.kestrel_alerts_id_seq,
  public.kestrel_deviations_id_seq, public.kestrel_freeze_checks_id_seq, public.kestrel_status_events_id_seq, public.news_candidate_link_flags_id_seq,
  public.news_candidate_links_id_seq, public.news_claim_scores_id_seq, public.news_claims_id_seq, public.news_classifications_id_seq,
  public.news_classify_runs_id_seq, public.news_link_history_id_seq, public.news_link_promotions_id_seq, public.news_process_batches_id_seq,
  public.news_processing_id_seq, public.office_config_history_id_seq, public.options_spend_id_seq, public.prices_daily_quarantine_id_seq,
  public.ripple_forecasts_id_seq, public.ripple_outcomes_id_seq, public.system_errors_id_seq, public.today_briefs_id_seq
to authenticated;

grant select, update, usage on sequence public.demo_usage_id_seq, public.demo_feedback_id_seq to anon, authenticated;

-- Functions.
grant execute on function
  public.earnings_forecasts_immutable(), public.fund_trades_immutable(), public.news_claim_scores_check(), public.news_label_no_delete(),
  public.news_label_no_update(), public.news_process_no_delete(), public.news_process_no_update(), public.news_processing_guard(),
  public.news_wilson_lower(integer,integer,double precision), public.office_known_at_ok(jsonb), public.office_ny_day(timestamp with time zone),
  public.ripple_append_only(), public.rls_auto_enable(), public.system_errors_prune(), public.today_briefs_no_change(),
  public.track_record_no_delete()
to anon;

grant execute on function
  public.earnings_forecasts_immutable(), public.fund_trades_immutable(), public.news_claim_scores_check(), public.news_label_no_delete(),
  public.news_label_no_update(), public.news_process_no_delete(), public.news_process_no_update(), public.news_processing_guard(),
  public.news_wilson_lower(integer,integer,double precision), public.office_known_at_ok(jsonb), public.office_ny_day(timestamp with time zone),
  public.ripple_append_only(), public.rls_auto_enable(), public.system_errors_prune(), public.today_briefs_no_change(),
  public.track_record_no_delete()
to authenticated;

grant execute on function
  public.earnings_forecasts_immutable(), public.fund_trades_immutable(), public.news_claim_scores_check(), public.news_label_no_delete(),
  public.news_label_no_update(), public.news_process_no_delete(), public.news_process_no_update(), public.news_processing_guard(),
  public.news_wilson_lower(integer,integer,double precision), public.office_known_at_ok(jsonb), public.office_ny_day(timestamp with time zone),
  public.ripple_append_only(), public.rls_auto_enable(), public.system_errors_prune(), public.today_briefs_no_change(),
  public.track_record_no_delete()
to public;

-- What postgres makes from then on.
alter default privileges for role postgres in schema public grant delete, insert, maintain, references, select, trigger, truncate, update on tables to anon;
alter default privileges for role postgres in schema public grant delete, insert, maintain, references, select, trigger, truncate, update on tables to authenticated;
alter default privileges for role postgres in schema public grant select, update, usage on sequences to anon;
alter default privileges for role postgres in schema public grant select, update, usage on sequences to authenticated;
alter default privileges for role postgres in schema public grant execute on functions to anon;
alter default privileges for role postgres in schema public grant execute on functions to authenticated;
alter default privileges for role postgres grant execute on functions to public;

commit;
