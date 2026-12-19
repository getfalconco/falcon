-- Falcon Analyst Office (spec: Falcon_Analist_Ofisi_Sema.pdf, section 9).
--
-- The office of agents behind Falcon writes documents; members only ever see
-- Falcon. Library: packages/engine/src/office (shared by the website and the
-- engine worker), notes in apps/web/lib/office/README.md.
--
--   office_runs     every agent run: agent, layer, trigger, tokens, cost, status
--   office_docs     every document an agent writes (data_pack ... answer);
--                   immutable, only its status moves (draft -> cleared or
--                   blocked; cleared -> superseded or blocked)
--   office_doc_index (view) office_docs plus the Falcon Fund's analysis
--                   documents (fund_docs: idea, quant_report, macro_view) as
--                   shared documents; fund_docs itself is not changed
--   office_jobs     the job queue (a plain table, FOR UPDATE SKIP LOCKED),
--                   driven by the functions office_job_enqueue / _claim /
--                   _step / _finish / _fail
--   user_theses     a member's reason for holding a name and sell rule
--   watch_rules     what Falcon watches for a member, and the last result
--   twin_books      Falcon's paper copy of a member's portfolio
--   twin_trades     the copy's paper fills (insert only, like fund_trades)
--   feed_items      every Today feed entry, its read state and replies
--
-- Who sees what: shared documents (company layer) are readable by every
-- signed-in member once cleared; everything else only by its owner. Only the
-- service role (the website's server and the engine, DATABASE_URL) writes.
--
-- No look-ahead: every stored fact and input carries the time it was known
-- (`asOf`), and a document records `known_at`, the newest data it rests on.
--
-- Idempotent (create ... if not exists, create or replace): registered in
-- packages/engine/scripts/migrate.ts.

/* ------------------------------------------------------------------ helpers */

-- Every element of a facts or inputs list is an object stamped with the time it was known.
create or replace function public.office_known_at_ok(items jsonb) returns boolean
  language sql immutable set search_path = '' as $$
  select jsonb_typeof(items) = 'array' and not exists (
    select 1 from jsonb_array_elements(items) e
    where jsonb_typeof(e) <> 'object' or coalesce(e->>'asOf', '') = ''
  )
$$;

-- The New York date (the office's day).
create or replace function public.office_ny_day(at timestamptz default now()) returns date
  language sql stable set search_path = '' as $$
  select (at at time zone 'America/New_York')::date
$$;

/* ------------------------------------------------------------------ office_runs */

create table if not exists public.office_runs (
  id text primary key,
  agent text not null,
  layer text not null check (layer in ('company', 'user', 'face')),
  trigger text not null check (trigger in ('schedule', 'event', 'user', 'falcon', 'alert', 'system')),
  trigger_ref text,
  -- Owner of a user-layer run; never set on a company-layer run (shared work keeps no member data).
  user_id uuid references auth.users (id) on delete cascade,
  job_id uuid,
  tickers text[] not null default '{}',
  day date not null,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  status text not null default 'running' check (status in ('running', 'ok', 'failed', 'skipped', 'no_credit')),
  model text,
  input_tokens bigint not null default 0,
  output_tokens bigint not null default 0,
  cache_read_tokens bigint not null default 0,
  cache_write_tokens bigint not null default 0,
  cost_usd numeric(12, 6) not null default 0 check (cost_usd >= 0),
  -- What the run was given: [{ kind, id, label, asOf }] (fund InputRef).
  inputs jsonb not null default '[]' check (public.office_known_at_ok(inputs)),
  notes jsonb not null default '[]',
  error text,
  created_at timestamptz not null default now(),
  check (layer <> 'company' or user_id is null),
  check (layer <> 'user' or user_id is not null)
);
create index if not exists office_runs_day_idx on public.office_runs (day, started_at desc);
create index if not exists office_runs_agent_idx on public.office_runs (agent, started_at desc);
create index if not exists office_runs_user_idx on public.office_runs (user_id, started_at desc) where user_id is not null;
create index if not exists office_runs_job_idx on public.office_runs (job_id) where job_id is not null;
create index if not exists office_runs_status_idx on public.office_runs (status, started_at desc);

-- A run is a record: identity never changes, the outcome is written once.
-- Rows go only with their member's account (the auth.users cascade).
create or replace function public.office_runs_guard() returns trigger
  language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    if old.user_id is not null and not exists (select 1 from auth.users u where u.id = old.user_id) then
      return old;
    end if;
    raise exception 'office_runs is the record of agent work: delete of % refused', old.id;
  end if;
  if old.status <> 'running' then
    raise exception 'office_runs: run % is finished (%) and cannot change', old.id, old.status;
  end if;
  if (new.id, new.agent, new.layer, new.trigger, new.trigger_ref, new.user_id, new.job_id, new.tickers, new.day, new.started_at, new.created_at)
     is distinct from (old.id, old.agent, old.layer, old.trigger, old.trigger_ref, old.user_id, old.job_id, old.tickers, old.day, old.started_at, old.created_at) then
    raise exception 'office_runs: only the outcome of run % may be written', old.id;
  end if;
  return new;
end $$;

drop trigger if exists office_runs_guard on public.office_runs;
create trigger office_runs_guard before update or delete on public.office_runs
  for each row execute function public.office_runs_guard();

/* ------------------------------------------------------------------ office_docs */

create table if not exists public.office_docs (
  id text primary key,
  kind text not null check (kind in ('data_pack', 'event_note', 'test_report', 'macro_view', 'risk_brief', 'thesis_check', 'twin_trade', 'morning_note', 'alert', 'answer')),
  scope text not null check (scope in ('shared', 'user')),
  user_id uuid references auth.users (id) on delete cascade,
  tickers text[] not null default '{}',
  -- Ids of the documents this one rests on (office or fund): the "How I found this" chain.
  inputs text[] not null default '{}',
  -- Every figure in the text: [{ id, label, value, unit, source, asOf }] (fund Fact); text cites {F3}.
  facts jsonb not null default '[]' check (public.office_known_at_ok(facts)),
  title text not null check (length(title) between 1 and 300),
  summary text not null default '',
  body jsonb not null default '{}' check (jsonb_typeof(body) = 'object'),
  status text not null default 'draft' check (status in ('draft', 'cleared', 'blocked', 'superseded')),
  status_at timestamptz,
  status_reason text,
  superseded_by text,
  agent text not null,
  run_id text,
  job_id uuid,
  cost_usd numeric(12, 6) not null default 0 check (cost_usd >= 0),
  day date not null,
  -- The newest data the document rests on (never after it was written).
  known_at timestamptz not null,
  created_at timestamptz not null default now(),
  check ((scope = 'shared') = (user_id is null)),
  check (kind not in ('data_pack', 'event_note', 'test_report', 'macro_view') or scope = 'shared'),
  check (kind not in ('risk_brief', 'thesis_check', 'twin_trade', 'morning_note', 'answer') or scope = 'user'),
  check (known_at <= created_at + interval '1 minute'),
  check (status <> 'superseded' or superseded_by is not null)
);
create index if not exists office_docs_tickers_idx on public.office_docs using gin (tickers);
create index if not exists office_docs_inputs_idx on public.office_docs using gin (inputs);
create index if not exists office_docs_kind_idx on public.office_docs (kind, created_at desc);
create index if not exists office_docs_user_idx on public.office_docs (user_id, created_at desc) where user_id is not null;
create index if not exists office_docs_status_idx on public.office_docs (status, created_at desc);
create index if not exists office_docs_day_idx on public.office_docs (day, kind);
create index if not exists office_docs_run_idx on public.office_docs (run_id) where run_id is not null;
create index if not exists office_docs_job_idx on public.office_docs (job_id) where job_id is not null;

-- New documents are drafts; a shared document never rests on a member's, a member's only on shared ones or their own.
create or replace function public.office_docs_before_insert() returns trigger
  language plpgsql set search_path = '' as $$
begin
  if new.status <> 'draft' then
    raise exception 'office_docs: % must be written as a draft; Compliance clears it', new.id;
  end if;
  new.tickers := coalesce((select array_agg(distinct upper(btrim(t)) order by upper(btrim(t))) from unnest(new.tickers) t where btrim(t) <> ''), '{}');
  if exists (
    select 1 from public.office_docs d
    where d.id = any (new.inputs) and d.scope = 'user' and (new.scope = 'shared' or d.user_id is distinct from new.user_id)
  ) then
    raise exception 'office_docs: % may not rest on a member''s private document', new.id;
  end if;
  return new;
end $$;

drop trigger if exists office_docs_before_insert on public.office_docs;
create trigger office_docs_before_insert before insert on public.office_docs
  for each row execute function public.office_docs_before_insert();

-- Documents are never edited: a correction is a new document and the old one is superseded.
create or replace function public.office_docs_guard() returns trigger
  language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    if old.user_id is not null and not exists (select 1 from auth.users u where u.id = old.user_id) then
      return old;
    end if;
    raise exception 'office_docs are immutable: delete of % refused; supersede it instead', old.id;
  end if;
  if (new.id, new.kind, new.scope, new.user_id, new.tickers, new.inputs, new.facts, new.title, new.summary, new.body, new.agent, new.run_id, new.job_id, new.cost_usd, new.day, new.known_at, new.created_at)
     is distinct from (old.id, old.kind, old.scope, old.user_id, old.tickers, old.inputs, old.facts, old.title, old.summary, old.body, old.agent, old.run_id, old.job_id, old.cost_usd, old.day, old.known_at, old.created_at) then
    raise exception 'office_docs are immutable: only the status of % may change', old.id;
  end if;
  if not (
    (old.status = 'draft' and new.status in ('cleared', 'blocked', 'superseded'))
    or (old.status = 'cleared' and new.status in ('superseded', 'blocked'))
  ) then
    raise exception 'office_docs: % cannot move from % to %', old.id, old.status, new.status;
  end if;
  new.status_at := now();
  return new;
end $$;

drop trigger if exists office_docs_guard on public.office_docs;
create trigger office_docs_guard before update or delete on public.office_docs
  for each row execute function public.office_docs_guard();

-- One read surface: the office's documents and the fund's analysis documents
-- (idea -> event_note, quant_report -> test_report, macro_view), shared and
-- cleared by the fund's own compliance checks. Fund data packs are left out
-- (they carry raw quote tables).
create or replace view public.office_doc_index with (security_invoker = true) as
select d.id, 'office'::text as origin, d.kind, d.scope, d.user_id, d.tickers, d.inputs, d.facts, d.title, d.summary, d.body,
       d.status, d.status_at, d.superseded_by, d.agent, d.run_id, d.job_id, d.cost_usd::numeric as cost_usd, d.day, d.known_at, d.created_at
from public.office_docs d
union all
select f.id, 'fund'::text,
       case f.body->>'kind' when 'idea' then 'event_note' when 'quant_report' then 'test_report' else 'macro_view' end,
       'shared'::text, null::uuid,
       case when coalesce(f.body->'body'->>'ticker', '') <> '' then array[upper(f.body->'body'->>'ticker')] else '{}'::text[] end,
       array(select jsonb_array_elements_text(case when jsonb_typeof(f.body->'parents') = 'array' then f.body->'parents' else '[]'::jsonb end)),
       case when jsonb_typeof(f.body->'facts') = 'array' then f.body->'facts' else '[]'::jsonb end,
       coalesce(f.body->>'title', ''), coalesce(f.body->>'summary', ''),
       case when jsonb_typeof(f.body->'body') = 'object' then f.body->'body' else '{}'::jsonb end,
       case when f.body->>'status' = 'superseded' or f.body->'body'->>'supersededBy' is not null then 'superseded' else 'cleared' end,
       null::timestamptz, f.body->'body'->>'supersededBy', coalesce(f.body->>'agentId', 'fund'), f.body->>'runId', null::uuid, 0::numeric,
       f.day, f.at, f.at
from public.fund_docs f
where f.body->>'kind' in ('idea', 'quant_report', 'macro_view');

/* ------------------------------------------------------------------ office_jobs (the queue) */

create table if not exists public.office_jobs (
  id uuid primary key default gen_random_uuid(),
  -- Which agent's work: one queue per kind, each with its own concurrency.
  queue text not null check (queue in ('data', 'research', 'quant', 'macro', 'risk', 'thesis', 'twin', 'morning', 'alert', 'compliance')),
  -- 1 a member started it, 2 an alert, 3 the schedule (claim order).
  source text not null check (source in ('user', 'alert', 'schedule')),
  priority smallint not null check (priority between 1 and 3),
  -- Budget bucket: company (shared work), user (per-member work), requested (member-started).
  layer text not null check (layer in ('company', 'user', 'requested')),
  -- The member the work is for or who asked for it (never shown to other members).
  user_id uuid references auth.users (id) on delete cascade,
  tickers text[] not null default '{}',
  question text check (length(question) <= 2000),
  event_ref text,
  day date not null,
  -- queue, tickers, event, day and question hash (packages/engine/src/office/keys.ts jobDedupeKey).
  dedupe_key text not null,
  state text not null default 'queued' check (state in ('queued', 'running', 'done', 'failed', 'failed_no_credit', 'refused', 'cancelled')),
  -- The job card's real steps: [{ key, label, state, at }].
  steps jsonb not null default '[]' check (jsonb_typeof(steps) = 'array'),
  step integer not null default 0,
  -- What a step hands the next one (the interim runner runs each step in its own request).
  payload jsonb not null default '{}' check (jsonb_typeof(payload) = 'object'),
  -- Failed attempts so far; at most max_attempts - 1 retries.
  attempts integer not null default 0,
  max_attempts integer not null default 3 check (max_attempts between 1 and 5),
  run_after timestamptz not null default now(),
  locked_by text,
  locked_until timestamptz,
  estimate_usd numeric(12, 6) not null default 0 check (estimate_usd >= 0),
  cost_usd numeric(12, 6) not null default 0 check (cost_usd >= 0),
  doc_ids text[] not null default '{}',
  result_doc_id text,
  parent_job_id uuid references public.office_jobs (id) on delete set null,
  -- Why it failed or was refused (member_limit, system_cap, no_credit, or the error).
  error text,
  created_at timestamptz not null default now(),
  started_at timestamptz,
  finished_at timestamptz,
  updated_at timestamptz not null default now(),
  check (layer <> 'user' or user_id is not null)
);
-- Dedupe: one live (queued, running) or finished job per key; failed and refused ones leave room for a new try.
create unique index if not exists office_jobs_dedupe_idx on public.office_jobs (dedupe_key) where state in ('queued', 'running', 'done');
create index if not exists office_jobs_claim_idx on public.office_jobs (priority, run_after, created_at) where state in ('queued', 'running');
create index if not exists office_jobs_user_day_idx on public.office_jobs (user_id, day, layer) where user_id is not null;
create index if not exists office_jobs_layer_day_idx on public.office_jobs (layer, day);
create index if not exists office_jobs_state_idx on public.office_jobs (state, updated_at desc);
create index if not exists office_jobs_tickers_idx on public.office_jobs using gin (tickers);
create index if not exists office_jobs_parent_idx on public.office_jobs (parent_job_id) where parent_job_id is not null;

/*
 * office_job_enqueue(p jsonb) -> { outcome: queued | existing | refused, reason, job, used, spent_usd }
 *
 * p: queue, source, layer, user_id, tickers, question, event_ref, day,
 *    dedupe_key, steps, payload, max_attempts, estimate_usd, parent_job_id,
 *    member_limit (requested jobs counted against the member, optional),
 *    system_cap_usd (the layer's daily cap, optional).
 *
 * One transaction: a job with the same key that is queued, running or done
 * is returned as it is (free); otherwise the member's daily count and the
 * layer's daily spend are checked and the job is queued, or written as
 * refused (logged, never run).
 */
create or replace function public.office_job_enqueue(p jsonb) returns jsonb
  language plpgsql set search_path = '' as $$
declare
  v_key text := p->>'dedupe_key';
  v_day date := coalesce((p->>'day')::date, public.office_ny_day());
  v_layer text := p->>'layer';
  v_user uuid := nullif(p->>'user_id', '')::uuid;
  v_estimate numeric := coalesce((p->>'estimate_usd')::numeric, 0);
  v_job public.office_jobs;
  v_used integer := null;
  v_spent numeric := null;
  v_reason text := null;
begin
  if coalesce(v_key, '') = '' then raise exception 'office_job_enqueue: dedupe_key is required'; end if;
  perform pg_advisory_xact_lock(hashtextextended('office_job:' || v_key, 0));
  select * into v_job from public.office_jobs where dedupe_key = v_key and state in ('queued', 'running', 'done') limit 1;
  if found then
    return jsonb_build_object('outcome', 'existing', 'reason', null, 'job', to_jsonb(v_job), 'used', null, 'spent_usd', null);
  end if;

  if p ? 'member_limit' and v_user is not null then
    perform pg_advisory_xact_lock(hashtextextended('office_member:' || v_user::text || ':' || v_day::text, 0));
    select count(*) into v_used from public.office_jobs
      where user_id = v_user and layer = 'requested' and day = v_day and state in ('queued', 'running', 'done') and parent_job_id is null;
    if v_used >= (p->>'member_limit')::integer then v_reason := 'member_limit'; end if;
  end if;

  if v_reason is null and p ? 'system_cap_usd' then
    perform pg_advisory_xact_lock(hashtextextended('office_cap:' || v_layer || ':' || v_day::text, 0));
    select coalesce(sum(case when state in ('failed', 'failed_no_credit', 'cancelled') then cost_usd else greatest(cost_usd, estimate_usd) end), 0)
      into v_spent from public.office_jobs where layer = v_layer and day = v_day and state <> 'refused';
    if v_spent + v_estimate > (p->>'system_cap_usd')::numeric then v_reason := 'system_cap'; end if;
  end if;

  insert into public.office_jobs (queue, source, priority, layer, user_id, tickers, question, event_ref, day, dedupe_key, state, steps, payload, max_attempts, estimate_usd, parent_job_id, error, finished_at)
  values (
    p->>'queue', p->>'source',
    case p->>'source' when 'user' then 1 when 'alert' then 2 else 3 end,
    v_layer, v_user,
    coalesce(array(select upper(btrim(x)) from jsonb_array_elements_text(case when jsonb_typeof(p->'tickers') = 'array' then p->'tickers' else '[]'::jsonb end) x where btrim(x) <> ''), '{}'),
    nullif(p->>'question', ''), nullif(p->>'event_ref', ''), v_day, v_key,
    case when v_reason is null then 'queued' else 'refused' end,
    case when jsonb_typeof(p->'steps') = 'array' then p->'steps' else '[]'::jsonb end, case when jsonb_typeof(p->'payload') = 'object' then p->'payload' else '{}'::jsonb end,
    coalesce((p->>'max_attempts')::integer, 3), v_estimate,
    nullif(p->>'parent_job_id', '')::uuid, v_reason,
    case when v_reason is null then null else now() end
  )
  returning * into v_job;
  return jsonb_build_object('outcome', case when v_reason is null then 'queued' else 'refused' end, 'reason', v_reason, 'job', to_jsonb(v_job), 'used', v_used, 'spent_usd', v_spent);
end $$;

/*
 * office_job_claim(p jsonb) -> the claimed job, or null
 *
 * p: worker (who holds the lease), lease_seconds (default 120), queues
 *    (array, optional), concurrency ({ queue: n }, optional), job_id
 *    (optional: the interim runner claims the job its page is driving).
 *
 * Takes the most urgent runnable job: queued and due, or running between
 * steps (lease released) or with a lease that ran out. A lease that ran out
 * mid-step counts as a failed attempt; past max_attempts the job fails.
 * Claims are serialized (one advisory lock), so the per-queue concurrency
 * holds exactly.
 */
create or replace function public.office_job_claim(p jsonb) returns jsonb
  language plpgsql set search_path = '' as $$
declare
  v_worker text := coalesce(nullif(p->>'worker', ''), 'worker');
  v_lease integer := coalesce((p->>'lease_seconds')::integer, 120);
  v_only uuid := nullif(p->>'job_id', '')::uuid;
  v_job public.office_jobs;
  v_tries integer := 0;
begin
  perform pg_advisory_xact_lock(hashtextextended('office_job_claim', 0));
  loop
    v_tries := v_tries + 1;
    if v_tries > 10 then return null; end if;
    select j.* into v_job from public.office_jobs j
    where j.run_after <= now()
      and (j.state = 'queued' or (j.state = 'running' and (j.locked_until is null or j.locked_until < now())))
      and (v_only is null or j.id = v_only)
      and (jsonb_typeof(p->'queues') is distinct from 'array' or j.queue in (select jsonb_array_elements_text(p->'queues')))
      and (
        (p->'concurrency'->>j.queue) is null
        or (select count(*) from public.office_jobs r where r.queue = j.queue and r.state = 'running' and r.locked_until > now()) < (p->'concurrency'->>j.queue)::integer
      )
    order by j.priority, j.run_after, j.created_at
    limit 1
    for update skip locked;
    if not found then return null; end if;

    if v_job.state = 'running' and v_job.locked_by is not null then
      -- The last holder's lease ran out before it wrote its step: a failed attempt.
      if v_job.attempts + 1 >= v_job.max_attempts then
        update public.office_jobs
          set state = 'failed', attempts = attempts + 1, error = 'A step did not finish in time.', locked_by = null, locked_until = null, finished_at = now(), updated_at = now()
          where id = v_job.id;
        if v_only is not null then return null; end if;
        continue;
      end if;
      update public.office_jobs set attempts = attempts + 1, error = 'A step did not finish in time; retried.' where id = v_job.id;
    end if;

    update public.office_jobs
      set state = 'running', locked_by = v_worker, locked_until = now() + make_interval(secs => v_lease),
          started_at = coalesce(started_at, now()), updated_at = now()
      where id = v_job.id
      returning * into v_job;
    return to_jsonb(v_job);
  end loop;
end $$;

/*
 * office_job_step(p jsonb) -> the job, or null when the lease was lost
 *
 * p: id, worker, step (index of the next step), steps (the card's list),
 *    payload (replaces), cost_usd (added), doc_ids (appended), keep_lease
 *    (true: hold the lease for the next step, lease_seconds; default false:
 *    release it so any runner can take the next step).
 */
create or replace function public.office_job_step(p jsonb) returns jsonb
  language plpgsql set search_path = '' as $$
declare
  v_job public.office_jobs;
  v_keep boolean := coalesce((p->>'keep_lease')::boolean, false);
begin
  update public.office_jobs set
    step = coalesce((p->>'step')::integer, step),
    steps = case when jsonb_typeof(p->'steps') = 'array' then p->'steps' else steps end,
    payload = case when jsonb_typeof(p->'payload') = 'object' then p->'payload' else payload end,
    cost_usd = cost_usd + coalesce((p->>'cost_usd')::numeric, 0),
    doc_ids = doc_ids || coalesce(array(select jsonb_array_elements_text(case when jsonb_typeof(p->'doc_ids') = 'array' then p->'doc_ids' else '[]'::jsonb end)), '{}'),
    locked_by = case when v_keep then locked_by else null end,
    locked_until = case when v_keep then now() + make_interval(secs => coalesce((p->>'lease_seconds')::integer, 120)) else null end,
    updated_at = now()
  where id = (p->>'id')::uuid and state = 'running' and locked_by = p->>'worker'
  returning * into v_job;
  if not found then return null; end if;
  return to_jsonb(v_job);
end $$;

/* office_job_finish(p jsonb): p: id, worker, result_doc_id, doc_ids, steps, cost_usd -> the job, or null when the lease was lost. */
create or replace function public.office_job_finish(p jsonb) returns jsonb
  language plpgsql set search_path = '' as $$
declare
  v_job public.office_jobs;
begin
  update public.office_jobs set
    state = 'done',
    result_doc_id = coalesce(nullif(p->>'result_doc_id', ''), result_doc_id),
    doc_ids = doc_ids || coalesce(array(select jsonb_array_elements_text(case when jsonb_typeof(p->'doc_ids') = 'array' then p->'doc_ids' else '[]'::jsonb end)), '{}'),
    steps = case when jsonb_typeof(p->'steps') = 'array' then p->'steps' else steps end,
    cost_usd = cost_usd + coalesce((p->>'cost_usd')::numeric, 0),
    error = null, locked_by = null, locked_until = null, finished_at = now(), updated_at = now()
  where id = (p->>'id')::uuid and state = 'running' and locked_by = p->>'worker'
  returning * into v_job;
  if not found then return null; end if;
  return to_jsonb(v_job);
end $$;

/*
 * office_job_fail(p jsonb): p: id, worker, error, no_credit (terminal
 * failed_no_credit, never retried), retryable (default true),
 * retry_delay_seconds, steps, cost_usd -> the job (queued again or failed),
 * or null when the lease was lost.
 */
create or replace function public.office_job_fail(p jsonb) returns jsonb
  language plpgsql set search_path = '' as $$
declare
  v_job public.office_jobs;
  v_no_credit boolean := coalesce((p->>'no_credit')::boolean, false);
  v_retry boolean := coalesce((p->>'retryable')::boolean, true);
begin
  update public.office_jobs set
    attempts = attempts + 1,
    state = case
      when v_no_credit then 'failed_no_credit'
      when v_retry and attempts + 1 < max_attempts then 'queued'
      else 'failed' end,
    run_after = case when v_retry and not v_no_credit and attempts + 1 < max_attempts
      then now() + make_interval(secs => coalesce((p->>'retry_delay_seconds')::integer, 30)) else run_after end,
    finished_at = case when v_no_credit or not v_retry or attempts + 1 >= max_attempts then now() else null end,
    steps = case when jsonb_typeof(p->'steps') = 'array' then p->'steps' else steps end,
    cost_usd = cost_usd + coalesce((p->>'cost_usd')::numeric, 0),
    error = left(coalesce(p->>'error', 'failed'), 500),
    locked_by = null, locked_until = null, updated_at = now()
  where id = (p->>'id')::uuid and state = 'running' and locked_by = p->>'worker'
  returning * into v_job;
  if not found then return null; end if;
  return to_jsonb(v_job);
end $$;

/* ------------------------------------------------------------------ user_theses */

create table if not exists public.user_theses (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  ticker text not null check (ticker = upper(ticker) and length(ticker) between 1 and 12),
  thesis text not null check (length(thesis) between 1 and 2000),
  -- "Ne olursa satarim": the rule the member confirmed, in one sentence.
  sell_rule text check (length(sell_rule) <= 600),
  source text not null check (source in ('first_look', 'meet', 'chat', 'import')),
  -- The message the thesis came from (feed item or chat message id).
  source_ref text,
  confirmed_at timestamptz,
  status text not null default 'active' check (status in ('active', 'retired')),
  retired_at timestamptz,
  last_checked_at timestamptz,
  last_check_state text check (last_check_state in ('holds', 'at_risk', 'broken', 'unknown')),
  last_check_doc_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists user_theses_active_idx on public.user_theses (user_id, ticker) where status = 'active';
create index if not exists user_theses_ticker_idx on public.user_theses (ticker) where status = 'active';
create index if not exists user_theses_user_idx on public.user_theses (user_id, created_at desc);

/* ------------------------------------------------------------------ watch_rules */

create table if not exists public.watch_rules (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  thesis_id uuid references public.user_theses (id) on delete cascade,
  ticker text check (ticker is null or ticker = upper(ticker)),
  kind text not null check (kind in ('thesis_rule', 'price_move', 'event', 'setting')),
  rule_text text not null check (length(rule_text) between 1 and 600),
  -- The condition as code checks it (thresholds, event types); never written by a model.
  spec jsonb not null default '{}' check (jsonb_typeof(spec) = 'object'),
  alert_level text not null default 'important' check (alert_level in ('all', 'important', 'critical')),
  active boolean not null default true,
  state text not null default 'unknown' check (state in ('ok', 'triggered', 'unknown')),
  last_checked_at timestamptz,
  last_triggered_at timestamptz,
  last_doc_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists watch_rules_user_idx on public.watch_rules (user_id) where active;
create index if not exists watch_rules_ticker_idx on public.watch_rules (ticker) where active and ticker is not null;
create index if not exists watch_rules_thesis_idx on public.watch_rules (thesis_id) where thesis_id is not null;

/* ------------------------------------------------------------------ twin_books, twin_trades */

create table if not exists public.twin_books (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references auth.users (id) on delete cascade,
  status text not null default 'active' check (status in ('active', 'paused')),
  currency text not null default 'USD',
  -- The copy starts as the member's portfolio at this time and value.
  seeded_at timestamptz not null default now(),
  start_value numeric(18, 4) not null default 0 check (start_value >= 0),
  -- The member's holdings the copy started from: [{ ticker, shares, cost }] (positive shares only).
  seed jsonb not null default '[]' check (jsonb_typeof(seed) = 'array'),
  -- Cached from the seed and twin_trades (the trades are the record): cash and [{ ticker, shares, cost }].
  cash numeric(18, 4) not null default 0,
  positions jsonb not null default '[]' check (jsonb_typeof(positions) = 'array'),
  last_round_day date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.twin_trades (
  id text primary key,
  book_id uuid not null references public.twin_books (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  day date not null,
  at timestamptz not null default now(),
  ticker text not null check (ticker = upper(ticker)),
  -- No shorts and no leverage: buys and sells of what the copy holds only.
  side text not null check (side in ('buy', 'sell')),
  shares numeric(18, 6) not null check (shares > 0),
  quote_price numeric(18, 6) not null check (quote_price > 0),
  quote_at timestamptz not null,
  quote_source text not null,
  bid numeric(18, 6),
  ask numeric(18, 6),
  fill_price numeric(18, 6) not null check (fill_price > 0),
  notional numeric(18, 4) not null check (notional > 0),
  slippage_bps numeric(10, 3) not null default 0,
  round_id text,
  -- The twin_trade document with the reasoning ("paper, not advice").
  doc_id text,
  known_at timestamptz not null,
  check (quote_at <= at + interval '1 minute'),
  check (known_at <= at + interval '1 minute')
);
create index if not exists twin_trades_book_idx on public.twin_trades (book_id, at desc);
create index if not exists twin_trades_user_idx on public.twin_trades (user_id, day desc);
create index if not exists twin_trades_ticker_idx on public.twin_trades (ticker, at desc);

-- The paper book of record: fills are never changed or removed (rows go only with their member's account).
create or replace function public.twin_trades_guard() returns trigger
  language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'DELETE' and not exists (select 1 from auth.users u where u.id = old.user_id) then
    return old;
  end if;
  raise exception 'twin_trades is the paper book of record: % refused. Book a correcting trade instead.', tg_op;
end $$;

drop trigger if exists twin_trades_guard on public.twin_trades;
create trigger twin_trades_guard before update or delete on public.twin_trades
  for each row execute function public.twin_trades_guard();

-- The Twin's fixed rules the database holds too: at most 3 fills a day and 10 in 7 days per book, and no sell beyond what the copy holds.
create or replace function public.twin_trades_before_insert() returns trigger
  language plpgsql set search_path = '' as $$
declare
  v_held numeric;
begin
  perform pg_advisory_xact_lock(hashtextextended('twin_book:' || new.book_id::text, 0));
  if (select user_id from public.twin_books where id = new.book_id) is distinct from new.user_id then
    raise exception 'twin_trades: book % is not this member''s', new.book_id;
  end if;
  if (select count(*) from public.twin_trades where book_id = new.book_id and day = new.day) >= 3 then
    raise exception 'twin_trades: the copy already made 3 trades on %', new.day;
  end if;
  if (select count(*) from public.twin_trades where book_id = new.book_id and day > new.day - 7 and day <= new.day) >= 10 then
    raise exception 'twin_trades: the copy already made 10 trades in the 7 days to %', new.day;
  end if;
  if new.side = 'sell' then
    -- Held = the seed's shares plus net fills on record.
    select coalesce((
             select sum((x->>'shares')::numeric) from public.twin_books b, jsonb_array_elements(b.seed) x
             where b.id = new.book_id and upper(x->>'ticker') = new.ticker
           ), 0)
         + coalesce((
             select sum(case when t.side = 'buy' then t.shares else -t.shares end) from public.twin_trades t
             where t.book_id = new.book_id and t.ticker = new.ticker
           ), 0)
      into v_held;
    if new.shares > v_held + 0.000001 then
      raise exception 'twin_trades: sell of % % is more than the copy holds (no shorts)', new.shares, new.ticker;
    end if;
  end if;
  return new;
end $$;

drop trigger if exists twin_trades_before_insert on public.twin_trades;
create trigger twin_trades_before_insert before insert on public.twin_trades
  for each row execute function public.twin_trades_before_insert();

/* ------------------------------------------------------------------ feed_items */

create table if not exists public.feed_items (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  kind text not null check (kind in ('first_message', 'message', 'morning_note', 'alert', 'twin_trade', 'job_result', 'thesis', 'reply')),
  author text not null default 'falcon' check (author in ('falcon', 'member')),
  title text check (length(title) <= 300),
  body text not null default '' check (length(body) <= 20000),
  -- Structured parts the card draws (fact list, tickers, chart spec); figures come from facts.
  data jsonb not null default '{}' check (jsonb_typeof(data) = 'object'),
  doc_id text,
  job_id uuid,
  reply_to uuid references public.feed_items (id) on delete cascade,
  -- One morning note a day, one alert per story: e.g. morning_note:2026-12-19.
  dedupe_key text,
  show_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  read_at timestamptz,
  dismissed_at timestamptz,
  notified_at timestamptz,
  updated_at timestamptz not null default now(),
  check ((kind = 'reply') = (reply_to is not null))
);
create unique index if not exists feed_items_dedupe_idx on public.feed_items (user_id, dedupe_key) where dedupe_key is not null;
create index if not exists feed_items_user_idx on public.feed_items (user_id, show_at desc) where reply_to is null;
create index if not exists feed_items_unread_idx on public.feed_items (user_id) where read_at is null and reply_to is null;
create index if not exists feed_items_reply_idx on public.feed_items (reply_to, created_at) where reply_to is not null;
create index if not exists feed_items_doc_idx on public.feed_items (doc_id) where doc_id is not null;
create index if not exists feed_items_job_idx on public.feed_items (job_id) where job_id is not null;

/* ------------------------------------------------------------------ security */

alter table public.office_runs enable row level security;
alter table public.office_docs enable row level security;
alter table public.office_jobs enable row level security;
alter table public.user_theses enable row level security;
alter table public.watch_rules enable row level security;
alter table public.twin_books enable row level security;
alter table public.twin_trades enable row level security;
alter table public.feed_items enable row level security;

revoke all on public.office_runs, public.office_docs, public.office_jobs, public.user_theses, public.watch_rules, public.twin_books, public.twin_trades, public.feed_items from anon, authenticated, public;
revoke all on public.office_doc_index from anon, authenticated, public;
grant select on public.office_runs, public.office_docs, public.office_jobs, public.user_theses, public.watch_rules, public.twin_books, public.twin_trades, public.feed_items to authenticated;
grant all on public.office_runs, public.office_docs, public.office_jobs, public.user_theses, public.watch_rules, public.twin_books, public.twin_trades, public.feed_items to service_role;
grant select on public.office_doc_index to service_role;

-- Reads only: no insert, update or delete policy, so only the service role writes.
drop policy if exists office_docs_read on public.office_docs;
create policy office_docs_read on public.office_docs for select to authenticated
  using (status = 'cleared' and (scope = 'shared' or user_id = (select auth.uid())));
drop policy if exists office_runs_read on public.office_runs;
create policy office_runs_read on public.office_runs for select to authenticated using (user_id = (select auth.uid()));
drop policy if exists office_jobs_read on public.office_jobs;
create policy office_jobs_read on public.office_jobs for select to authenticated using (user_id = (select auth.uid()));
drop policy if exists user_theses_read on public.user_theses;
create policy user_theses_read on public.user_theses for select to authenticated using (user_id = (select auth.uid()));
drop policy if exists watch_rules_read on public.watch_rules;
create policy watch_rules_read on public.watch_rules for select to authenticated using (user_id = (select auth.uid()));
drop policy if exists twin_books_read on public.twin_books;
create policy twin_books_read on public.twin_books for select to authenticated using (user_id = (select auth.uid()));
drop policy if exists twin_trades_read on public.twin_trades;
create policy twin_trades_read on public.twin_trades for select to authenticated using (user_id = (select auth.uid()));
drop policy if exists feed_items_read on public.feed_items;
create policy feed_items_read on public.feed_items for select to authenticated using (user_id = (select auth.uid()));

revoke all on function public.office_job_enqueue(jsonb), public.office_job_claim(jsonb), public.office_job_step(jsonb), public.office_job_finish(jsonb), public.office_job_fail(jsonb) from public, anon, authenticated;
grant execute on function public.office_job_enqueue(jsonb), public.office_job_claim(jsonb), public.office_job_step(jsonb), public.office_job_finish(jsonb), public.office_job_fail(jsonb) to service_role;
revoke all on function public.office_runs_guard(), public.office_docs_guard(), public.office_docs_before_insert(), public.twin_trades_guard(), public.twin_trades_before_insert() from public, anon, authenticated;

notify pgrst, 'reload schema';
