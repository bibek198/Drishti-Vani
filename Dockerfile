# syntax=docker/dockerfile:1

# ── Build: compile the static bundle ──────────────────────────────────────────
FROM node:24-alpine AS build
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

COPY . .

# No secrets at build time: the Gemini key lives only in the proxy service (server/).
# The bundle calls /api on its own origin, which nginx forwards to the proxy.
ENV DRISHTI_BASE_PATH=/

RUN npm run build

# ── Serve: static files on port 3000; /api is forwarded to the proxy (server/) ──
FROM nginx:1.27-alpine AS serve
COPY docker/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html
EXPOSE 3000
HEALTHCHECK --interval=10s --timeout=3s --start-period=5s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3000/ >/dev/null || exit 1
CMD ["nginx", "-g", "daemon off;"]
