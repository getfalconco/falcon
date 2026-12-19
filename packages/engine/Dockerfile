# Analyst Office worker (Railway). Build context: the repo root (railway up from
# the root). Installs the engine and its workspace deps only; no website build.
FROM node:24-slim
RUN npm install -g pnpm@10.33.0
WORKDIR /app
COPY . .
RUN pnpm install --frozen-lockfile --filter "@falcon/engine..."
WORKDIR /app/packages/engine
ENV NODE_ENV=production
# node is PID 1 so SIGTERM reaches the worker's own handler (finish steps in flight, then exit).
CMD ["node", "--import", "tsx", "src/cli/office-worker.ts", "--parallel", "2", "--step-ms", "180000"]
