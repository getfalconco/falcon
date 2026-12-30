# The jobs on Railway. Build context: the repo root. Two services use this image and differ only in their start command:
#   node --import tsx src/main.ts events     every 15 minutes
#   node --import tsx src/main.ts daily      every hour
FROM node:24-slim
RUN npm install -g pnpm@10.33.0
WORKDIR /app
# Only what the jobs need, so that nothing local can slip in.
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY packages/collectors packages/collectors
COPY packages/data-jobs packages/data-jobs
# The one reader of the financials file, for the projections and the price forecasts.
COPY apps/web/lib/falcon/financials.ts apps/web/lib/falcon/
# --ignore-scripts: the repo's own install script sets up git hooks, which are not here.
RUN pnpm install --frozen-lockfile --prod --ignore-scripts --filter "@falcon/data-jobs..."
# The emails count with the web app's own files (packages/data-jobs/EMAILS.md), which need no package of it.
COPY apps/web/app/app apps/web/app/app
COPY apps/web/lib apps/web/lib
WORKDIR /app/packages/data-jobs
# The Workflows page's data needs about 2 GB while it is made; memory is paid by use, so Node may not take more.
ENV NODE_ENV=production NODE_OPTIONS=--max-old-space-size=2048
USER node
# Without a start command nothing runs by accident: this only says how the locks and the budget stand.
CMD ["node", "--import", "tsx", "src/main.ts", "check"]
