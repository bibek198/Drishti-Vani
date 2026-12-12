# syntax=docker/dockerfile:1
# Inspection proxy: holds GEMINI_API_KEY server-side. No dependencies and no build step;
# Node 24 runs the TypeScript sources directly (built-in type stripping).
# Build from the repo root: docker build -f server/Dockerfile .
FROM node:24-alpine
WORKDIR /app
ENV NODE_ENV=production \
    PORT=8787
# package.json only for "type": "module".
COPY package.json ./
COPY server/src ./server/src
USER node
EXPOSE 8787
HEALTHCHECK --interval=10s --timeout=3s --start-period=5s --retries=3 \
  CMD wget -qO- http://127.0.0.1:8787/api/health >/dev/null || exit 1
CMD ["node", "server/src/index.ts"]
