-- Closes what is left of the old app in `public` for the two roles the public key can act as: anon (signed out) and authenticated
-- (every account). Tables, views, sequences and functions of the old app only, by name. Of the new app's own it closes two counters, which
-- nobody but its functions needs, and touches nothing else.
-- Nothing is dropped, emptied or renamed, the policies stay, and postgres, service_role and the jobs' own roles keep what they have.
-- NOT RUN. Run it only after all migrations of 29 December and after the new version is live: the old site's Today page reads feed_items
-- with the visitor's own sign-in.
-- From here on a new table, sequence or function in public is open to nobody but postgres and service_role: its own migration must grant.
-- To undo: supabase/not-run/close_old_tables.rollback.sql

begin;
set local lock_timeout = '5s';

-- Tables and views.
revoke all on table
  public.account_deletion_tasks, public.admin_audit_log, public.attention_daily, public.attention_subjects, public.calendar_events,
  public.calendar_refresh, public.chokepoint_ais_crossings, public.chokepoint_ais_runs, public.chokepoint_transits_ais, public.desk_memory,
  public.desk_sessions, public.desk_usage, public.earnings_calendar, public.earnings_forecasts, public.feed_items, public.filing_sweep_state,
  public.forecast_matchups, public.fund_docs, public.fund_messages, public.fund_nav, public.fund_runs, public.fund_slots, public.fund_state,
  public.fund_trades, public.fund_wakes, public.graph_edges, public.historical_events, public.internship_applications, public.internship_cycles,
  public.internship_intern_tasks, public.internship_interns, public.internship_interview_slots, public.internship_interviews,
  public.internship_submissions, public.internship_task_docs, public.kestrel_alerts, public.kestrel_costs, public.kestrel_decisions,
  public.kestrel_deviations, public.kestrel_experiment, public.kestrel_freeze_checks, public.kestrel_nav, public.kestrel_portfolios,
  public.kestrel_runs, public.kestrel_status_events, public.kestrel_trades, public.news_candidate_link_flags, public.news_candidate_links,
  public.news_claim_outcomes, public.news_claim_scores, public.news_claims, public.news_classifications, public.news_classify_runs,
  public.news_filings, public.news_items, public.news_link_history, public.news_link_promotions, public.news_outcomes, public.news_process_batches,
  public.news_processing, public.news_stories, public.news_story_sources, public.news_sweep_state, public.news_time_corrections, public.office_config,
  public.office_config_history, public.office_docs, public.office_jobs, public.office_runs, public.onboarding_responses, public.options_daily,
  public.options_spend, public.portfolio_accounts, public.portfolio_holdings_history, public.portfolio_positions, public.power_daily,
  public.power_hourly, public.prices_daily, public.prices_daily_quarantine, public.prices_listings, public.prices_splits, public.ripple_forecasts,
  public.ripple_judgments, public.ripple_outcomes, public.short_interest, public.sightings_cards, public.system_errors, public.today_briefs,
  public.tsa_daily, public.twin_books, public.twin_trades, public.user_theses, public.watch_rules, public.kestrel_positions,
  public.news_candidate_links_active, public.news_claim_scores_current, public.news_story_times, public.office_doc_index, public.options_latest
from public, anon, authenticated;

-- Row level security is on for all of them today. Said again, so that it holds whatever happened in between.
alter table public.account_deletion_tasks enable row level security;
alter table public.admin_audit_log enable row level security;
alter table public.attention_daily enable row level security;
alter table public.attention_subjects enable row level security;
alter table public.calendar_events enable row level security;
alter table public.calendar_refresh enable row level security;
alter table public.chokepoint_ais_crossings enable row level security;
alter table public.chokepoint_ais_runs enable row level security;
alter table public.chokepoint_transits_ais enable row level security;
alter table public.desk_memory enable row level security;
alter table public.desk_sessions enable row level security;
alter table public.desk_usage enable row level security;
alter table public.earnings_calendar enable row level security;
alter table public.earnings_forecasts enable row level security;
alter table public.feed_items enable row level security;
alter table public.filing_sweep_state enable row level security;
alter table public.forecast_matchups enable row level security;
alter table public.fund_docs enable row level security;
alter table public.fund_messages enable row level security;
alter table public.fund_nav enable row level security;
alter table public.fund_runs enable row level security;
alter table public.fund_slots enable row level security;
alter table public.fund_state enable row level security;
alter table public.fund_trades enable row level security;
alter table public.fund_wakes enable row level security;
alter table public.graph_edges enable row level security;
alter table public.historical_events enable row level security;
alter table public.internship_applications enable row level security;
alter table public.internship_cycles enable row level security;
alter table public.internship_intern_tasks enable row level security;
alter table public.internship_interns enable row level security;
alter table public.internship_interview_slots enable row level security;
alter table public.internship_interviews enable row level security;
alter table public.internship_submissions enable row level security;
alter table public.internship_task_docs enable row level security;
alter table public.kestrel_alerts enable row level security;
alter table public.kestrel_costs enable row level security;
alter table public.kestrel_decisions enable row level security;
alter table public.kestrel_deviations enable row level security;
alter table public.kestrel_experiment enable row level security;
alter table public.kestrel_freeze_checks enable row level security;
alter table public.kestrel_nav enable row level security;
alter table public.kestrel_portfolios enable row level security;
alter table public.kestrel_runs enable row level security;
alter table public.kestrel_status_events enable row level security;
alter table public.kestrel_trades enable row level security;
alter table public.news_candidate_link_flags enable row level security;
alter table public.news_candidate_links enable row level security;
alter table public.news_claim_outcomes enable row level security;
alter table public.news_claim_scores enable row level security;
alter table public.news_claims enable row level security;
alter table public.news_classifications enable row level security;
alter table public.news_classify_runs enable row level security;
alter table public.news_filings enable row level security;
alter table public.news_items enable row level security;
alter table public.news_link_history enable row level security;
alter table public.news_link_promotions enable row level security;
alter table public.news_outcomes enable row level security;
alter table public.news_process_batches enable row level security;
alter table public.news_processing enable row level security;
alter table public.news_stories enable row level security;
alter table public.news_story_sources enable row level security;
alter table public.news_sweep_state enable row level security;
alter table public.news_time_corrections enable row level security;
alter table public.office_config enable row level security;
alter table public.office_config_history enable row level security;
alter table public.office_docs enable row level security;
alter table public.office_jobs enable row level security;
alter table public.office_runs enable row level security;
alter table public.onboarding_responses enable row level security;
alter table public.options_daily enable row level security;
alter table public.options_spend enable row level security;
alter table public.portfolio_accounts enable row level security;
alter table public.portfolio_holdings_history enable row level security;
alter table public.portfolio_positions enable row level security;
alter table public.power_daily enable row level security;
alter table public.power_hourly enable row level security;
alter table public.prices_daily enable row level security;
alter table public.prices_daily_quarantine enable row level security;
alter table public.prices_listings enable row level security;
alter table public.prices_splits enable row level security;
alter table public.ripple_forecasts enable row level security;
alter table public.ripple_judgments enable row level security;
alter table public.ripple_outcomes enable row level security;
alter table public.short_interest enable row level security;
alter table public.sightings_cards enable row level security;
alter table public.system_errors enable row level security;
alter table public.today_briefs enable row level security;
alter table public.tsa_daily enable row level security;
alter table public.twin_books enable row level security;
alter table public.twin_trades enable row level security;
alter table public.user_theses enable row level security;
alter table public.watch_rules enable row level security;

-- The counters behind their ids.
revoke all on sequence
  public.admin_audit_log_id_seq, public.chokepoint_ais_runs_id_seq, public.historical_events_id_seq, public.kestrel_alerts_id_seq,
  public.kestrel_deviations_id_seq, public.kestrel_freeze_checks_id_seq, public.kestrel_status_events_id_seq, public.news_candidate_link_flags_id_seq,
  public.news_candidate_links_id_seq, public.news_claim_scores_id_seq, public.news_claims_id_seq, public.news_classifications_id_seq,
  public.news_classify_runs_id_seq, public.news_link_history_id_seq, public.news_link_promotions_id_seq, public.news_process_batches_id_seq,
  public.news_processing_id_seq, public.office_config_history_id_seq, public.options_spend_id_seq, public.prices_daily_quarantine_id_seq,
  public.ripple_forecasts_id_seq, public.ripple_outcomes_id_seq, public.system_errors_id_seq, public.today_briefs_id_seq
from public, anon, authenticated;

-- Those of the new app, which the default rights below had opened. note_demo_usage and send_demo_feedback write with their owner's rights.
revoke all on sequence public.demo_usage_id_seq, public.demo_feedback_id_seq from public, anon, authenticated;

-- Functions. A trigger needs no right to run its function, so the triggers go on working.
revoke all on function
  public.desk_usage_add(uuid,date,numeric,integer), public.earnings_forecasts_immutable(), public.fund_trades_immutable(),
  public.kestrel_add_deviation(text,text,uuid,text), public.kestrel_claim_alert(text,text,text), public.kestrel_reject_change(),
  public.kestrel_runs_guard(), public.kestrel_set_status(text,text,uuid,text), public.news_claim_scores_check(), public.news_label_no_delete(),
  public.news_label_no_update(), public.news_link_stats(timestamp with time zone,text), public.news_process_no_delete(),
  public.news_process_no_update(), public.news_processing_guard(), public.news_wilson_lower(integer,integer,double precision),
  public.office_config_history_guard(), public.office_docs_before_insert(), public.office_docs_guard(),
  public.office_duo_limit(text,integer,integer,integer), public.office_job_claim(jsonb), public.office_job_enqueue(jsonb),
  public.office_job_fail(jsonb), public.office_job_finish(jsonb), public.office_job_step(jsonb), public.office_known_at_ok(jsonb),
  public.office_ny_day(timestamp with time zone), public.office_runs_guard(), public.office_twin_reset(jsonb), public.ripple_append_only(),
  public.rls_auto_enable(), public.system_errors_prune(), public.today_briefs_no_change(), public.track_record_no_delete(),
  public.twin_trades_before_insert(), public.twin_trades_guard()
from public, anon, authenticated;

-- What postgres makes from now on. (supabase_admin has the same defaults in public; only Supabase itself can change those.)
alter default privileges for role postgres in schema public revoke all on tables from anon, authenticated;
alter default privileges for role postgres in schema public revoke all on sequences from anon, authenticated;
alter default privileges for role postgres in schema public revoke all on functions from anon, authenticated;
alter default privileges for role postgres revoke execute on functions from public;

commit;
