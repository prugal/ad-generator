# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

```bash
npm run dev      # Start dev server (localhost:3000)
npm run build    # Production build
npm start        # Start production server
npm run lint     # Run ESLint
npm run test     # Run Vitest test suite
```

## Architecture

This is a **Next.js (App Router) + Supabase SaaS app** that generates AI-powered product descriptions for Russian classified platforms (Avito, Youla) using Google Gemini.

### Key layers

**Client → API Route → LLM Service → Database**

- `app/` — Next.js App Router pages and API routes
- `components/` — React UI components (`AdGenerator.tsx` is the main complex form)
- `services/` — Business logic: auth, credits, LLM providers, payments
- `hooks/` — React hooks (`useAuth.tsx`, `useYandexMetrika.tsx`)
- `types.ts` — Shared TypeScript types (`CategoryId`, `Tone`, `AppState`)

### LLM provider system (`services/llm/`)

Abstract dual-provider setup. `index.ts` exposes a factory that returns Gemini or Polza.ai based on `LLM_PRIMARY_PROVIDER` / `LLM_FALLBACK_PROVIDER` env vars. In dev, Gemini is primary; in prod, Polza.ai is primary with Gemini as fallback.

### API routes (`app/api/`)

- `POST /api/generate` — Core ad generation (calls LLM with image + form data)
- `POST /api/optimize` — SEO keyword extraction
- `GET|POST /api/credits` — Credit balance
- `POST /api/payment/create` — Robokassa payment URL
- `POST /api/payment/result` — Robokassa webhook callback
- `GET /api/cabinet/*` — User dashboard data (history, payments, transactions)

### State management

Zustand stores in `services/authStore.ts` and `services/creditStore.ts`. Auth is persisted to localStorage via Supabase sessions.

### Authentication

Supabase Auth with Google OAuth, Yandex OAuth, and email magic links. `services/authService.ts` wraps all auth operations.

### Payments

Robokassa integration in `services/robokassaService.ts`. MD5 signature verification for webhook security. Toggle between test/production mode via `ROBOKASSA_TEST_MODE`.

## Environment variables

```env
GOOGLE_API_KEY=                     # Gemini API key
NEXT_PUBLIC_SUPABASE_URL=
NEXT_PUBLIC_SUPABASE_ANON_KEY=
SUPABASE_URL=                       # Server-side
SUPABASE_SERVICE_ROLE_KEY=          # Server-side
ROBOKASSA_MERCHANT_LOGIN=
ROBOKASSA_PASSWORD1=
ROBOKASSA_PASSWORD2=
ROBOKASSA_TEST_MODE=true
RESEND_API_KEY=                     # Email
POLZA_API_KEY=                      # Fallback LLM
YANDEX_CLIENT_ID=                   # Yandex OAuth app client id
YANDEX_CLIENT_SECRET=               # Yandex OAuth app client secret (server-only)
NEXT_PUBLIC_SITE_URL=
NEXT_PUBLIC_APP_ENV=development
LLM_PRIMARY_PROVIDER=gemini         # gemini | polza
LLM_FALLBACK_PROVIDER=polza
```

## Testing

Tests live in `__tests__/`. Vitest runs in a jsdom environment with React Testing Library. Setup file is `vitest.setup.ts`.

## Documentation

In-depth docs are in `docs/`: architecture, API reference, component reference, deployment guide, user flows.
