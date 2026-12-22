# The full image has the compiler that better-sqlite3 needs.
FROM node:22-bookworm AS build
RUN npm install -g pnpm@11.9.0
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.json ./
COPY packages ./packages
COPY server ./server
RUN pnpm install --frozen-lockfile --prod

FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends sqlite3 && rm -rf /var/lib/apt/lists/*
COPY --from=build /app /app
RUN mkdir /data && chown node:node /data
USER node
WORKDIR /app/server
# node runs directly so that it receives SIGTERM.
CMD ["node", "--import", "tsx", "src/index.ts"]
