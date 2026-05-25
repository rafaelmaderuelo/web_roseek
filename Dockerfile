# ─────────────────────────────────────────────────────────────────────────────
# Build step runs LOCALLY before docker build:
#   npm run build   →  produces dist/server.cjs  (~100ms)
#
# dist/server.cjs is a fully self-contained CJS bundle (express included).
# Docker copies compiled output only — no npm, no node_modules, no network.
# ─────────────────────────────────────────────────────────────────────────────
FROM node:22-alpine

RUN apk add --no-cache tini

WORKDIR /app

# Copy compiled server (built locally — fully self-contained, no node_modules needed)
COPY dist/ ./dist/

# Copy static assets and config (overridable via volume mounts in compose)
COPY public/ ./public/
COPY config/ ./config/

EXPOSE 3000

ENTRYPOINT ["/sbin/tini", "--"]
CMD ["node", "dist/server.cjs"]
