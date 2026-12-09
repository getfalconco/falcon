Sightings removal, shelved 2026-12-02 (not committed, local only)

The user decided to keep Sightings for now ("sightings şuan kalsın"). An earlier
agent had removed Sightings from the code without committing. Those changes
were saved here and the working tree was restored to HEAD (515b461; still matches b155691 for these files) for them.

sightings-removal.patch = git diff --binary against HEAD 515b461, staged and
unstaged combined, plus the new untracked files that were part of the removal
(apps/mobile/src/features/shared/*, packages/engine/test/{http-retry,
options-cards,priced-in}.test.ts). Two files hold only part of their diff:
  apps/web/app/api/desk/chat/route.ts  only the comment hunk at line 283
                                       (the news `links` hunk belongs to
                                       another agent and stayed in the tree)
  apps/web/app/globals.css             only the two --f-w-sighting lines

Re-apply (from the repo root, on a tree where these files match HEAD 515b461):
  git apply --check --index research/_shelved/sightings-removal.patch
  git apply --index research/_shelved/sightings-removal.patch
If later commits touched these files, use: git apply --index --3way ...
(or --reject and fix the .rej hunks by hand).

Files in the patch (156):
  .github/workflows/options-daily.yml
  .github/workflows/sightings.yml
  apps/mobile/src/app/(tabs)/_layout.tsx
  apps/mobile/src/app/(tabs)/_layout.web.tsx
  apps/mobile/src/app/(tabs)/portfolio.tsx
  apps/mobile/src/app/(tabs)/sightings.tsx
  apps/mobile/src/app/(tabs)/today.tsx
  apps/mobile/src/app/(tabs)/you.tsx
  apps/mobile/src/app/_layout.tsx
  apps/mobile/src/app/add-ticker.tsx
  apps/mobile/src/app/backtest/[id].tsx
  apps/mobile/src/app/how-to-read.tsx
  apps/mobile/src/app/sighting/[id].tsx
  apps/mobile/src/app/ticker/[symbol].tsx
  apps/mobile/src/app/welcome.tsx
  apps/mobile/src/components/PushedScreen.tsx
  apps/mobile/src/components/TabBar.tsx
  apps/mobile/src/features/shared/Evidence.tsx
  apps/mobile/src/features/shared/format.ts
  apps/mobile/src/features/shared/parts.tsx
  apps/mobile/src/features/sightings/ConnectionGraph.tsx
  apps/mobile/src/features/sightings/DirectionRing.tsx
  apps/mobile/src/features/sightings/Segmented.tsx
  apps/mobile/src/features/sightings/SightingCard.tsx
  apps/mobile/src/features/sightings/fixture.ts
  apps/mobile/src/features/sightings/format.ts
  apps/mobile/src/lib/backtest.ts
  apps/mobile/src/lib/connections.ts
  apps/mobile/src/lib/env.ts
  apps/mobile/src/lib/holdings.ts
  apps/mobile/src/lib/howToRead.ts
  apps/mobile/src/lib/sheets.ts
  apps/mobile/src/lib/sightings.ts
  apps/mobile/src/theme.ts
  apps/web/app/api/calendar/route.ts
  apps/web/app/api/earnings-move/route.ts
  apps/web/app/api/help/route.ts
  apps/web/app/api/options/route.ts
  apps/web/app/api/sightings/route.ts
  apps/web/app/app/_components/CompactToday.tsx
  apps/web/app/app/_components/ContextPanel.tsx
  apps/web/app/app/_components/FeedNotice.tsx
  apps/web/app/app/_components/ListViews.tsx
  apps/web/app/app/_components/OptionsBlock.tsx
  apps/web/app/app/_components/Sidebar.tsx
  apps/web/app/app/_components/TopBar.tsx
  apps/web/app/app/_components/Workspace.tsx
  apps/web/app/app/_components/context.tsx
  apps/web/app/app/_components/explain.tsx
  apps/web/app/app/_components/graph-filters.tsx
  apps/web/app/app/_components/help/HelpChat.tsx
  apps/web/app/app/_components/parts.tsx
  apps/web/app/app/_components/settings/SettingsDialog.tsx
  apps/web/app/app/_components/split/dnd.tsx
  apps/web/app/app/_components/strategy/HistoryStudy.tsx
  apps/web/app/app/_components/strategy/RuleEditor.tsx
  apps/web/app/app/_components/strategy/StrategyContext.tsx
  apps/web/app/app/_components/strategy/Versions.tsx
  apps/web/app/app/_components/tabs/DashboardTab.tsx
  apps/web/app/app/_components/tabs/GraphTab.tsx
  apps/web/app/app/_components/tabs/OwnCard.tsx
  apps/web/app/app/_components/tabs/SightingTab.tsx
  apps/web/app/app/_components/tabs/StrategyTab.tsx
  apps/web/app/app/_components/tabs/TickerTab.tsx
  apps/web/lib/desk/app-actions.test.ts
  apps/web/lib/desk/app-actions.ts
  apps/web/lib/desk/citations.ts
  apps/web/lib/desk/followups.test.ts
  apps/web/lib/desk/glossary.ts
  apps/web/lib/desk/reply-sources.ts
  apps/web/lib/desk/system.ts
  apps/web/lib/desk/tools/command.ts
  apps/web/lib/desk/tools/falcon.ts
  apps/web/lib/desk/tools/iv.ts
  apps/web/lib/desk/tools/scoreboard.ts
  apps/web/lib/help/guide.ts
  apps/web/lib/options-api.ts
  apps/web/lib/options-display.test.ts
  apps/web/lib/options-display.ts
  apps/web/lib/portfolio-holdings.ts
  apps/web/lib/sightings-options.test.ts
  apps/web/lib/sightings-options.ts
  apps/web/lib/sw-source.ts
  apps/web/lib/workspace/attention.test.ts
  apps/web/lib/workspace/attention.ts
  apps/web/lib/workspace/feed.ts
  apps/web/lib/workspace/fixture.ts
  apps/web/lib/workspace/graph-api.ts
  apps/web/lib/workspace/graph-filter.ts
  apps/web/lib/workspace/graph.ts
  apps/web/lib/workspace/layout.ts
  apps/web/lib/workspace/own-card.test.ts
  apps/web/lib/workspace/own-card.ts
  apps/web/lib/workspace/positions-view.ts
  apps/web/lib/workspace/sightings.ts
  apps/web/lib/workspace/strategies.ts
  package.json
  packages/backtest/README.md
  packages/backtest/package.json
  packages/backtest/src/event-study.ts
  packages/backtest/src/index.ts
  packages/backtest/src/sighting.ts
  packages/backtest/src/spec.ts
  packages/backtest/test/sighting.test.ts
  packages/engine/README.md
  packages/engine/docs/events-study.md
  packages/engine/package.json
  packages/engine/scripts/backfill-straddle.ts
  packages/engine/scripts/migrate.ts
  packages/engine/scripts/scoreboard.ts
  packages/engine/src/cli/options-daily.ts
  packages/engine/src/cli/sightings.ts
  packages/engine/src/detectors/README.md
  packages/engine/src/detectors/types.ts
  packages/engine/src/graph/extract.ts
  packages/engine/src/graph/universe.ts
  packages/engine/src/index.ts
  packages/engine/src/judge.ts
  packages/engine/src/ledger.ts
  packages/engine/src/market.ts
  packages/engine/src/options/README.md
  packages/engine/src/options/cards.ts
  packages/engine/src/options/chains.ts
  packages/engine/src/options/cli.ts
  packages/engine/src/options/cost.ts
  packages/engine/src/options/daily.ts
  packages/engine/src/options/sightings-options.ts
  packages/engine/src/options/store.ts
  packages/engine/src/pipeline.ts
  packages/engine/src/prices/daily.ts
  packages/engine/src/quality.ts
  packages/engine/src/rank.ts
  packages/engine/src/study/forward.ts
  packages/engine/src/study/scoreboard.ts
  packages/engine/src/summary.ts
  packages/engine/src/supabase.ts
  packages/engine/src/validate.ts
  packages/engine/src/vote.ts
  packages/engine/src/yahoo.ts
  packages/engine/test/explain.test.ts
  packages/engine/test/feature-mix.test.ts
  packages/engine/test/forward-study.test.ts
  packages/engine/test/http-retry.test.ts
  packages/engine/test/options-cards.test.ts
  packages/engine/test/options-daily.test.ts
  packages/engine/test/priced-in.test.ts
  packages/engine/test/rank.test.ts
  packages/engine/test/run.test.ts
  packages/engine/test/trust.test.ts
  packages/engine/test/v1.test.ts
  packages/engine/test/validate.test.ts
  packages/engine/test/vote.test.ts
  packages/ripple/src/index.ts
  apps/web/app/app/_components/lab/desk-snapshot.ts
  apps/web/app/globals.css
  apps/web/app/api/desk/chat/route.ts
