-- News impact calibration, rule impact-rule-v1 (packages/engine/src/news/impact-rule.ts):
-- two nullable columns on public.news_classifications so a label written
-- with the rule keeps the model's own impact next to the rule's.
--
--   model_impact  the impact the classifier model returned ('high', 'mid',
--                 'low', 'none'); null on every row written before the rule
--                 (their impact is the model's).
--   impact_rule   the rule version and, when it lowered a high, the reason
--                 ("impact-rule-v1: high to mid (repeat)"); null before.
--
-- Only labels under prompt_version 'news-v1.1+impact-rule-v1' (the same
-- prompt plus the rule) fill them, and only when the live job runs with
-- NEWS_IMPACT_RULE=impact-rule-v1. No existing row changes: the table stays
-- append-only (the 20261208 triggers refuse UPDATE), adding nullable columns
-- rewrites nothing.
--
-- Server only. Additive and idempotent. Not in scripts/migrate.ts's list
-- until it is approved; apply with
--   pnpm --filter @falcon/engine run migrate
-- after adding "20261216_news_impact_rule.sql" to that list.
--
-- Rollback (by hand):
--   alter table public.news_classifications drop column if exists impact_rule;
--   alter table public.news_classifications drop column if exists model_impact;
--   notify pgrst, 'reload schema';

alter table public.news_classifications add column if not exists model_impact text check (model_impact in ('high', 'mid', 'low', 'none'));
alter table public.news_classifications add column if not exists impact_rule text;

notify pgrst, 'reload schema';
