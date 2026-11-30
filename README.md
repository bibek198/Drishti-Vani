# Drishti-Vani (दृष्टि-वाणी)

A silence-by-default visual co-pilot for blind and low-vision users in India. On-device object
detection keeps a short spatial memory and answers spoken questions in ≤ 20 words. It only
speaks without being asked when a vehicle is closing in fast.

## Stack

Vite · React 18 · TypeScript (strict) · Tailwind CSS v4 · TensorFlow.js COCO-SSD · Web Audio ·
Web Speech · Gemini 1.5 Flash

## Getting started

```bash
npm install
cp .env.example .env.local   # add VITE_GEMINI_API_KEY
npm run dev
```

## Scripts

| Script              | Purpose                         |
| ------------------- | ------------------------------- |
| `npm run dev`       | Start the dev server            |
| `npm run build`     | Type-check and production build |
| `npm run typecheck` | `tsc` with no emit              |
| `npm run lint`      | ESLint (strict type-checked)    |
| `npm run format`    | Prettier write                  |
| `npm run test`      | Vitest                          |

## Layout

- `src/config/constants.ts` holds `DRISHTI_CONFIG`, the immutable thresholds
- `src/contracts/` holds the domain schemas and the typed event bus
- `src/engine/{vision,audio,cloud}/` holds the runtime subsystems
- `src/ui/` holds the accessible interface and the evaluator HUD
