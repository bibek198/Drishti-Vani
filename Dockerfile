# syntax=docker/dockerfile:1

# ── Build: compile the static bundle ──────────────────────────────────────────
FROM node:24-alpine AS build
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

COPY . .

# Optional cloud inspection. Empty by default: the app starts and runs without any key,
# and cloud features show "key not set". Values passed here are embedded in public JS.
ARG VITE_GEMINI_API_KEY=""
ARG VITE_GEMINI_MODEL=""
ENV VITE_GEMINI_API_KEY=$VITE_GEMINI_API_KEY \
    VITE_GEMINI_MODEL=$VITE_GEMINI_MODEL \
    DRISHTI_BASE_PATH=/

RUN npm run build

# ── Serve: static files on port 3000 ──────────────────────────────────────────
FROM nginx:1.27-alpine AS serve
COPY docker/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html
EXPOSE 3000
HEALTHCHECK --interval=10s --timeout=3s --start-period=5s --retries=3 \
  CMD wget -qO- http://127.0.0.1:3000/ >/dev/null || exit 1
CMD ["nginx", "-g", "daemon off;"]
