/// <reference types="vite/client" />

interface ImportMetaEnv {
  /**
   * Origin of the inspection proxy (server/), for example https://api.example.com.
   * Unset or empty: same origin (/api is proxied by Vite in dev and nginx in Docker).
   * "off": cloud inspection disabled (static hosting without a proxy).
   * Never put a Gemini key in a VITE_* variable: those are embedded in the public bundle.
   */
  readonly VITE_API_BASE_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
