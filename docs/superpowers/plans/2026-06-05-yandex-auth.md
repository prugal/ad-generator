# Yandex Auth (OAuth Bridge) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Включить рабочий вход через Яндекс, реализовав собственный server-side OAuth-мост, который завершается обычной сессией Supabase.

**Architecture:** Клиент уходит full-page redirect на наш роут `/api/auth/yandex/start` → Яндекс → наш роут `/api/auth/yandex/callback`. Callback меняет `code` на токен и профиль Яндекса (server-to-server), через `supabaseAdmin` создаёт/находит пользователя по email и генерирует одноразовый magic-link `token_hash`, затем редиректит на `/auth/callback`, где клиент вызывает `verifyOtp` и получает Supabase-сессию. Единый ключ аккаунта — email.

**Tech Stack:** Next.js App Router (route handlers), Supabase JS (anon + admin/service role), Node `crypto`, Vitest (jsdom, alias `@` → корень).

---

## File Structure

- `services/yandexOAuth.ts` (новый) — чистая HTTP-логика Яндекса: построение authorize-URL, обмен кода на токен, запрос профиля. Без Next/Supabase зависимостей.
- `services/yandexSupabaseBridge.ts` (новый) — мост к Supabase: создать/найти пользователя и сгенерировать magic-link `token_hash` через `supabaseAdmin`.
- `app/api/auth/yandex/start/route.ts` (новый) — старт потока: `state` + httpOnly-cookie + редирект на Яндекс.
- `app/api/auth/yandex/callback/route.ts` (новый) — проверка `state`, обмен кода, профиль, мост, редирект на `/auth/callback`.
- `app/auth/callback/page.tsx` (правка) — ветка обработки `token_hash` + `type=magiclink` через `verifyOtp`.
- `services/authService.ts` (правка) — `startYandexLogin()`; убрать маппинг `custom:yandex`.
- `components/AuthButton.tsx` (правка) — включить кнопку Яндекса, направить клик в `startYandexLogin`.
- `__tests__/yandexOAuth.test.ts` (новый), `__tests__/yandexSupabaseBridge.test.ts` (новый).
- `CLAUDE.md` (правка) — задокументировать `YANDEX_CLIENT_ID` / `YANDEX_CLIENT_SECRET`.

---

## Task 1: Чистая HTTP-логика Яндекса (`services/yandexOAuth.ts`)

**Files:**
- Create: `services/yandexOAuth.ts`
- Test: `__tests__/yandexOAuth.test.ts`

- [ ] **Step 1: Написать падающий тест**

```ts
// __tests__/yandexOAuth.test.ts
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  buildAuthorizeUrl,
  exchangeCodeForToken,
  fetchYandexProfile,
} from '@/services/yandexOAuth';

describe('buildAuthorizeUrl', () => {
  it('строит authorize-URL со всеми обязательными параметрами', () => {
    const url = buildAuthorizeUrl({
      clientId: 'cid',
      redirectUri: 'https://app.example/api/auth/yandex/callback',
      state: 'st123',
    });
    expect(url).toContain('https://oauth.yandex.ru/authorize?');
    expect(url).toContain('response_type=code');
    expect(url).toContain('client_id=cid');
    expect(url).toContain('redirect_uri=https%3A%2F%2Fapp.example%2Fapi%2Fauth%2Fyandex%2Fcallback');
    expect(url).toContain('state=st123');
  });
});

describe('exchangeCodeForToken', () => {
  beforeEach(() => {
    global.fetch = vi.fn();
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('возвращает access_token при успешном ответе', async () => {
    (global.fetch as ReturnType<typeof vi.fn>).mockResolvedValue({
      ok: true,
      json: async () => ({ access_token: 'tok' }),
    });
    const token = await exchangeCodeForToken({
      code: 'c',
      clientId: 'cid',
      clientSecret: 'secret',
    });
    expect(token).toBe('tok');
  });

  it('бросает ошибку, если ответ не ok', async () => {
    (global.fetch as ReturnType<typeof vi.fn>).mockResolvedValue({
      ok: false,
      status: 400,
      json: async () => ({}),
    });
    await expect(
      exchangeCodeForToken({ code: 'c', clientId: 'cid', clientSecret: 'secret' }),
    ).rejects.toThrow(/token exchange failed/i);
  });
});

describe('fetchYandexProfile', () => {
  beforeEach(() => {
    global.fetch = vi.fn();
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('маппит default_email, id и display_name', async () => {
    (global.fetch as ReturnType<typeof vi.fn>).mockResolvedValue({
      ok: true,
      json: async () => ({
        id: '42',
        default_email: 'user@yandex.ru',
        display_name: 'Иван',
      }),
    });
    const profile = await fetchYandexProfile('tok');
    expect(profile).toEqual({ email: 'user@yandex.ru', yandexId: '42', name: 'Иван' });
  });

  it('бросает NO_EMAIL, если email отсутствует', async () => {
    (global.fetch as ReturnType<typeof vi.fn>).mockResolvedValue({
      ok: true,
      json: async () => ({ id: '42', display_name: 'Иван' }),
    });
    await expect(fetchYandexProfile('tok')).rejects.toThrow('NO_EMAIL');
  });
});
```

- [ ] **Step 2: Запустить тест — убедиться, что падает**

Run: `npm run test -- yandexOAuth`
Expected: FAIL — модуль `@/services/yandexOAuth` не существует / экспорты не найдены.

- [ ] **Step 3: Реализовать модуль**

```ts
// services/yandexOAuth.ts
const YANDEX_AUTHORIZE_URL = 'https://oauth.yandex.ru/authorize';
const YANDEX_TOKEN_URL = 'https://oauth.yandex.ru/token';
const YANDEX_INFO_URL = 'https://login.yandex.ru/info';

export interface YandexProfile {
  email: string;
  yandexId: string;
  name: string | null;
}

export function buildAuthorizeUrl(params: {
  clientId: string;
  redirectUri: string;
  state: string;
}): string {
  const query = new URLSearchParams({
    response_type: 'code',
    client_id: params.clientId,
    redirect_uri: params.redirectUri,
    state: params.state,
  });
  return `${YANDEX_AUTHORIZE_URL}?${query.toString()}`;
}

export async function exchangeCodeForToken(params: {
  code: string;
  clientId: string;
  clientSecret: string;
}): Promise<string> {
  const body = new URLSearchParams({
    grant_type: 'authorization_code',
    code: params.code,
    client_id: params.clientId,
    client_secret: params.clientSecret,
  });

  const response = await fetch(YANDEX_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  });

  if (!response.ok) {
    throw new Error(`Yandex token exchange failed: ${response.status}`);
  }

  const data = (await response.json()) as { access_token?: string };
  if (!data.access_token) {
    throw new Error('Yandex token response has no access_token');
  }
  return data.access_token;
}

export async function fetchYandexProfile(accessToken: string): Promise<YandexProfile> {
  const response = await fetch(`${YANDEX_INFO_URL}?format=json`, {
    headers: { Authorization: `OAuth ${accessToken}` },
  });

  if (!response.ok) {
    throw new Error(`Yandex profile request failed: ${response.status}`);
  }

  const data = (await response.json()) as {
    id?: string;
    default_email?: string;
    emails?: string[];
    display_name?: string;
    real_name?: string;
    login?: string;
  };

  const email = data.default_email ?? data.emails?.[0];
  if (!email) {
    throw new Error('NO_EMAIL');
  }

  return {
    email,
    yandexId: data.id ?? '',
    name: data.display_name ?? data.real_name ?? data.login ?? null,
  };
}
```

- [ ] **Step 4: Запустить тест — убедиться, что проходит**

Run: `npm run test -- yandexOAuth`
Expected: PASS — все 5 тестов зелёные.

- [ ] **Step 5: Commit**

```bash
git add services/yandexOAuth.ts __tests__/yandexOAuth.test.ts
git commit -m "feat: add pure Yandex OAuth HTTP helpers"
```

---

## Task 2: Мост к Supabase (`services/yandexSupabaseBridge.ts`)

**Files:**
- Create: `services/yandexSupabaseBridge.ts`
- Test: `__tests__/yandexSupabaseBridge.test.ts`

- [ ] **Step 1: Написать падающий тест**

```ts
// __tests__/yandexSupabaseBridge.test.ts
import { describe, it, expect, vi, beforeEach } from 'vitest';

const createUser = vi.fn();
const generateLink = vi.fn();

vi.mock('@/services/supabaseAdmin', () => ({
  supabaseAdmin: {
    auth: { admin: { createUser, generateLink } },
  },
}));

import { ensureUserAndCreateMagicToken } from '@/services/yandexSupabaseBridge';

const profile = { email: 'user@yandex.ru', yandexId: '42', name: 'Иван' };

beforeEach(() => {
  createUser.mockReset();
  generateLink.mockReset();
  generateLink.mockResolvedValue({
    data: { properties: { hashed_token: 'hash123' } },
    error: null,
  });
});

describe('ensureUserAndCreateMagicToken', () => {
  it('создаёт пользователя и возвращает hashed_token', async () => {
    createUser.mockResolvedValue({ data: { user: { id: 'u1' } }, error: null });
    const token = await ensureUserAndCreateMagicToken(profile);
    expect(createUser).toHaveBeenCalledWith({
      email: 'user@yandex.ru',
      email_confirm: true,
      user_metadata: { yandex_id: '42', full_name: 'Иван', provider: 'yandex' },
    });
    expect(token).toBe('hash123');
  });

  it('игнорирует ошибку "already registered" и всё равно генерирует токен', async () => {
    createUser.mockResolvedValue({
      data: { user: null },
      error: { message: 'A user with this email address has already been registered' },
    });
    const token = await ensureUserAndCreateMagicToken(profile);
    expect(token).toBe('hash123');
  });

  it('бросает ошибку при иной ошибке createUser', async () => {
    createUser.mockResolvedValue({
      data: { user: null },
      error: { message: 'database down' },
    });
    await expect(ensureUserAndCreateMagicToken(profile)).rejects.toThrow('database down');
  });

  it('бросает ошибку, если generateLink не вернул hashed_token', async () => {
    createUser.mockResolvedValue({ data: { user: { id: 'u1' } }, error: null });
    generateLink.mockResolvedValue({ data: { properties: {} }, error: null });
    await expect(ensureUserAndCreateMagicToken(profile)).rejects.toThrow(/magic link/i);
  });
});
```

- [ ] **Step 2: Запустить тест — убедиться, что падает**

Run: `npm run test -- yandexSupabaseBridge`
Expected: FAIL — модуль `@/services/yandexSupabaseBridge` не существует.

- [ ] **Step 3: Реализовать модуль**

```ts
// services/yandexSupabaseBridge.ts
import { supabaseAdmin } from './supabaseAdmin';
import type { YandexProfile } from './yandexOAuth';

const ALREADY_REGISTERED = /already.*registered|already exists/i;

export async function ensureUserAndCreateMagicToken(profile: YandexProfile): Promise<string> {
  const { error: createError } = await supabaseAdmin.auth.admin.createUser({
    email: profile.email,
    email_confirm: true,
    user_metadata: {
      yandex_id: profile.yandexId,
      full_name: profile.name,
      provider: 'yandex',
    },
  });

  if (createError && !ALREADY_REGISTERED.test(createError.message)) {
    throw new Error(createError.message);
  }

  const { data, error } = await supabaseAdmin.auth.admin.generateLink({
    type: 'magiclink',
    email: profile.email,
  });

  const hashedToken = data?.properties?.hashed_token;
  if (error || !hashedToken) {
    throw new Error(error?.message ?? 'Failed to generate magic link token');
  }

  return hashedToken;
}
```

- [ ] **Step 4: Запустить тест — убедиться, что проходит**

Run: `npm run test -- yandexSupabaseBridge`
Expected: PASS — все 4 теста зелёные.

- [ ] **Step 5: Commit**

```bash
git add services/yandexSupabaseBridge.ts __tests__/yandexSupabaseBridge.test.ts
git commit -m "feat: add Yandex->Supabase user bridge with magic-link token"
```

---

## Task 3: Старт-роут (`app/api/auth/yandex/start/route.ts`)

**Files:**
- Create: `app/api/auth/yandex/start/route.ts`

> Примечание: роуты — тонкая оркестрация; вся проверяемая логика покрыта тестами в Task 1–2. Этот и следующий роут проверяются вручную в Task 7.

- [ ] **Step 1: Реализовать роут**

```ts
// app/api/auth/yandex/start/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { randomBytes } from 'crypto';
import { buildAuthorizeUrl } from '@/services/yandexOAuth';

export async function GET(request: NextRequest) {
  const clientId = process.env.YANDEX_CLIENT_ID;
  const baseUrl = process.env.NEXT_PUBLIC_SITE_URL?.trim() || request.nextUrl.origin;

  if (!clientId) {
    return NextResponse.redirect(
      new URL('/auth/callback?error=' + encodeURIComponent('Вход через Яндекс не настроен.'), baseUrl),
    );
  }

  const state = randomBytes(16).toString('hex');
  const redirectUri = `${baseUrl}/api/auth/yandex/callback`;
  const authorizeUrl = buildAuthorizeUrl({ clientId, redirectUri, state });

  const response = NextResponse.redirect(authorizeUrl);
  response.cookies.set('yandex_oauth_state', state, {
    httpOnly: true,
    secure: baseUrl.startsWith('https://'),
    sameSite: 'lax',
    maxAge: 600,
    path: '/',
  });
  return response;
}
```

- [ ] **Step 2: Проверить сборку/типы**

Run: `npm run lint`
Expected: PASS — без ошибок ESLint/типов в новом файле.

- [ ] **Step 3: Commit**

```bash
git add app/api/auth/yandex/start/route.ts
git commit -m "feat: add Yandex OAuth start route with CSRF state cookie"
```

---

## Task 4: Callback-роут (`app/api/auth/yandex/callback/route.ts`)

**Files:**
- Create: `app/api/auth/yandex/callback/route.ts`

- [ ] **Step 1: Реализовать роут**

```ts
// app/api/auth/yandex/callback/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { exchangeCodeForToken, fetchYandexProfile } from '@/services/yandexOAuth';
import { ensureUserAndCreateMagicToken } from '@/services/yandexSupabaseBridge';

export async function GET(request: NextRequest) {
  const baseUrl = process.env.NEXT_PUBLIC_SITE_URL?.trim() || request.nextUrl.origin;
  const url = request.nextUrl;

  const failRedirect = (message: string) =>
    NextResponse.redirect(new URL('/auth/callback?error=' + encodeURIComponent(message), baseUrl));

  const code = url.searchParams.get('code');
  const state = url.searchParams.get('state');
  const cookieState = request.cookies.get('yandex_oauth_state')?.value;

  if (!code || !state || !cookieState || state !== cookieState) {
    const res = failRedirect('Ошибка авторизации Яндекса. Повторите вход.');
    res.cookies.delete('yandex_oauth_state');
    return res;
  }

  const clientId = process.env.YANDEX_CLIENT_ID;
  const clientSecret = process.env.YANDEX_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    return failRedirect('Вход через Яндекс не настроен.');
  }

  try {
    const accessToken = await exchangeCodeForToken({ code, clientId, clientSecret });
    const profile = await fetchYandexProfile(accessToken);
    const tokenHash = await ensureUserAndCreateMagicToken(profile);

    const redirectUrl = new URL('/auth/callback', baseUrl);
    redirectUrl.searchParams.set('token_hash', tokenHash);
    redirectUrl.searchParams.set('type', 'magiclink');

    const res = NextResponse.redirect(redirectUrl);
    res.cookies.delete('yandex_oauth_state');
    return res;
  } catch (error) {
    const message =
      error instanceof Error && error.message === 'NO_EMAIL'
        ? 'У аккаунта Яндекса нет доступного email. Разрешите доступ к email и повторите.'
        : 'Не удалось войти через Яндекс. Попробуйте ещё раз.';
    const res = failRedirect(message);
    res.cookies.delete('yandex_oauth_state');
    return res;
  }
}
```

- [ ] **Step 2: Проверить сборку/типы**

Run: `npm run lint`
Expected: PASS — без ошибок ESLint/типов.

- [ ] **Step 3: Commit**

```bash
git add app/api/auth/yandex/callback/route.ts
git commit -m "feat: add Yandex OAuth callback route bridging to Supabase session"
```

---

## Task 5: Обработка `token_hash` на странице callback (`app/auth/callback/page.tsx`)

**Files:**
- Modify: `app/auth/callback/page.tsx:31-38`

- [ ] **Step 1: Добавить ветку verifyOtp**

Найти существующий блок:

```tsx
        const oauthCode = queryParams.get('code');

        if (oauthCode) {
          const { error: exchangeError } = await supabase.auth.exchangeCodeForSession(oauthCode);
          if (exchangeError) {
            throw exchangeError;
          }
        } else {
```

Заменить на:

```tsx
        const oauthCode = queryParams.get('code');
        const tokenHash = queryParams.get('token_hash');
        const otpType = queryParams.get('type');

        if (tokenHash && otpType) {
          const { error: verifyError } = await supabase.auth.verifyOtp({
            token_hash: tokenHash,
            type: otpType as 'magiclink',
          });
          if (verifyError) {
            throw verifyError;
          }
        } else if (oauthCode) {
          const { error: exchangeError } = await supabase.auth.exchangeCodeForSession(oauthCode);
          if (exchangeError) {
            throw exchangeError;
          }
        } else {
```

- [ ] **Step 2: Проверить сборку/типы**

Run: `npm run lint`
Expected: PASS — без ошибок.

- [ ] **Step 3: Commit**

```bash
git add app/auth/callback/page.tsx
git commit -m "feat: handle magic-link token_hash in auth callback page"
```

---

## Task 6: Включить кнопку Яндекса (`authService.ts` + `AuthButton.tsx`)

**Files:**
- Modify: `services/authService.ts:44-59`
- Modify: `components/AuthButton.tsx:20-50,73`

- [ ] **Step 1: Добавить `startYandexLogin` в authService и убрать `custom:yandex`**

В `services/authService.ts` заменить строку маппинга провайдера внутри `signInWithOAuth`:

```ts
      const supabaseProvider = provider === 'yandex' ? 'custom:yandex' : provider;
```

на:

```ts
      const supabaseProvider = provider;
```

И добавить новую экспортируемую функцию сразу перед `export const authService = {` (после функции `buildSiteUrl`):

```ts
export function startYandexLogin(redirectPath: string): void {
  if (typeof window === 'undefined') return;
  try {
    sessionStorage.setItem('auth_redirect_path', redirectPath);
  } catch {
    // sessionStorage недоступен — продолжаем без сохранения пути
  }
  window.location.href = '/api/auth/yandex/start';
}
```

- [ ] **Step 2: Направить клик по Яндексу в новый поток в `AuthButton.tsx`**

Добавить импорт (заменить существующую строку импорта authService):

```ts
import { isOAuthProviderEnabled, startYandexLogin, type OAuthProvider } from '@/services/authService';
```

В начало `handleOAuthSignIn` (сразу после `if (isProcessing) return;`) добавить:

```ts
    if (provider === 'yandex') {
      if (typeof window !== 'undefined') {
        startYandexLogin(window.location.pathname);
      }
      return;
    }
```

- [ ] **Step 3: Включить кнопку и поправить подписи**

Заменить строку `disabled`:

```tsx
        disabled={isProcessing || isLoading || !isProviderEnabled || provider === 'yandex'}
```

на:

```tsx
        disabled={isProcessing || isLoading || !isProviderEnabled}
```

Заменить строку `title`:

```tsx
        title={provider === 'yandex' ? 'Яндекс OAuth скоро будет доступен' : (!isProviderEnabled ? 'Провайдер пока не настроен' : undefined)}
```

на:

```tsx
        title={!isProviderEnabled ? 'Провайдер пока не настроен' : undefined}
```

Заменить строку label:

```tsx
        {label ?? (provider === 'google' ? 'Войти через Google' : 'Войти через Яндекс (скоро)')}
```

на:

```tsx
        {label ?? (provider === 'google' ? 'Войти через Google' : 'Войти через Яндекс')}
```

- [ ] **Step 4: Проверить сборку/типы и существующие тесты**

Run: `npm run lint`
Expected: PASS.

Run: `npm run test`
Expected: PASS — существующие тесты (`Home`, `Credits`) и новые (`yandexOAuth`, `yandexSupabaseBridge`) зелёные.

- [ ] **Step 5: Commit**

```bash
git add services/authService.ts components/AuthButton.tsx
git commit -m "feat: enable Yandex login button via server OAuth bridge"
```

---

## Task 7: Документация env и ручная проверка

**Files:**
- Modify: `CLAUDE.md` (секция Environment variables)

- [ ] **Step 1: Добавить переменные окружения в CLAUDE.md**

В блок `## Environment variables` после строки `POLZA_API_KEY=` добавить:

```env
YANDEX_CLIENT_ID=                   # Yandex OAuth app client id
YANDEX_CLIENT_SECRET=               # Yandex OAuth app client secret (server-only)
```

- [ ] **Step 2: Локально задать env и поднять dev-сервер**

Убедиться, что в `.env.local` заданы `YANDEX_CLIENT_ID`, `YANDEX_CLIENT_SECRET`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `NEXT_PUBLIC_SITE_URL`.
В консоли Yandex OAuth добавлен Redirect URI: `<NEXT_PUBLIC_SITE_URL>/api/auth/yandex/callback`.

Run: `npm run dev`
Expected: сервер на `localhost:3000` без ошибок.

- [ ] **Step 3: Ручной прогон сценария**

1. Открыть приложение, открыть модалку входа.
2. Нажать «Войти через Яндекс» — должен произойти редирект на `oauth.yandex.ru`.
3. Подтвердить вход в Яндексе.
4. Вернуться на `/auth/callback`, увидеть «Успешный вход!», затем редирект на исходный путь / `/generator`.
5. Проверить, что в Supabase появился/найден пользователь с этим email и сессия активна (кабинет/кредиты доступны).

Expected: вход проходит до конца, сессия Supabase установлена.

- [ ] **Step 4: Проверка крайнего случая state (CSRF)**

Открыть вручную `<site>/api/auth/yandex/callback?code=fake&state=bad` без валидной cookie.
Expected: редирект на `/auth/callback?error=...` с сообщением «Ошибка авторизации Яндекса. Повторите вход.», сессия не создаётся.

- [ ] **Step 5: Commit**

```bash
git add CLAUDE.md
git commit -m "docs: document Yandex OAuth env vars"
```

---

## Self-Review

**Spec coverage:**
- Поток start→Yandex→callback→/auth/callback — Tasks 3, 4, 5. ✓
- `services/yandexOAuth.ts` (pure) — Task 1. ✓
- Приземление в Supabase-сессию через admin + magic-link — Task 2 (`generateLink` → `hashed_token`), Task 5 (`verifyOtp`). ✓
- Правка `/auth/callback` для `token_hash`+`type` — Task 5. ✓
- Включение кнопки и уход от `custom:yandex` — Task 6. ✓
- env `YANDEX_CLIENT_ID`/`YANDEX_CLIENT_SECRET` — Task 7. ✓
- Безопасность: `state` httpOnly+SameSite cookie + сверка — Tasks 3, 4; client_secret только сервер — Tasks 1, 4; NO_EMAIL → понятная ошибка — Tasks 1, 4. ✓
- Единый аккаунт по email — Task 2 (createUser + игнор «already registered», затем magiclink на тот же email). ✓
- Тесты Vitest для pure-логики и моста — Tasks 1, 2. ✓

**Placeholder scan:** плейсхолдеров нет; во всех шагах с кодом приведён полный код.

**Type consistency:** `YandexProfile { email, yandexId, name }` определён в Task 1 и используется в Task 2. `ensureUserAndCreateMagicToken(profile)` возвращает `string` (hashed_token), используется в Task 4. `startYandexLogin(redirectPath: string)` определён в Task 6 (authService) и вызывается там же (AuthButton). Имена cookie `yandex_oauth_state` согласованы между Task 3 и Task 4.
