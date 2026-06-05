# Авторизация через Яндекс — собственный OAuth-мост

**Дата:** 2026-06-05
**Статус:** утверждён, готов к планированию реализации

## Контекст

В проекте уже была попытка добавить вход через Яндекс через Supabase custom OAuth
provider (`custom:yandex`). Этот путь не заработал: Яндекс не является стандартным
OIDC-провайдером (его `login.yandex.ru/info` отдаёт нестандартный профиль без
`id_token`), а хостинговый Supabase Auth его «из коробки» не поддерживает. В
результате кнопка «Войти через Яндекс» сейчас жёстко отключена
(`AuthButton.tsx:49`, `provider === 'yandex'`), подпись «(скоро)».

Вся модель пользователя завязана на Supabase (кредиты, кабинет, RLS по `user_id`),
поэтому после входа через Яндекс пользователь обязан стать обычным
Supabase-пользователем.

**Выбранный подход:** собственный server-side OAuth-мост (Вариант B). Приложение в
Yandex OAuth уже зарегистрировано, `client_id` / `client_secret` доступны.

## Общая идея и поток

OAuth Authorization Code Flow с Яндексом полностью на нашем сервере, в конце —
«приземление» пользователя в обычную сессию Supabase.

```
[Кнопка «Войти через Яндекс»]
        │ full-page redirect
        ▼
GET /api/auth/yandex/start
  • генерит state (random), кладёт в httpOnly-cookie
  • сохраняет redirect-путь
  • 302 → https://oauth.yandex.ru/authorize?client_id&response_type=code&state&redirect_uri
        ▼
[Пользователь логинится в Яндексе]
        ▼
GET /api/auth/yandex/callback?code&state
  • сверяет state с cookie (CSRF)
  • code → токен (POST oauth.yandex.ru/token, server-to-server, с client_secret)
  • токен → профиль (GET login.yandex.ru/info?format=json)
  • через supabaseAdmin: найти/создать пользователя по email
  • generateLink({type:'magiclink'}) → hashed_token
  • 302 → /auth/callback?token_hash=...&type=magiclink
        ▼
/auth/callback (клиент)
  • supabase.auth.verifyOtp({token_hash, type:'magiclink'}) → сессия Supabase
  • редирект на сохранённый путь / /generator
```

## Компоненты и файлы

- **`app/api/auth/yandex/start/route.ts`** (новый) — старт потока: `state` + cookie +
  редирект на Яндекс.
- **`app/api/auth/yandex/callback/route.ts`** (новый) — обмен кода, профиль, upsert
  пользователя, генерация magic-токена, редирект на `/auth/callback`.
- **`services/yandexOAuth.ts`** (новый) — чистая логика: построение authorize-URL,
  обмен кода на токен, запрос профиля, маппинг профиля → `{ email, yandexId, name }`.
  Без Next-зависимостей, легко тестируется.
- **`app/auth/callback/page.tsx`** (правка) — добавить ветку обработки `token_hash` +
  `type=magiclink` через `verifyOtp` (сейчас умеет только `code` и hash-токены).
- **`components/AuthButton.tsx`** (правка) — убрать жёсткий `disabled` и подпись
  «(скоро)» для Яндекса; клик по Яндексу делает
  `window.location.href = '/api/auth/yandex/start?redirect=...'` вместо Supabase-OAuth.
- **`services/authService.ts` / `authStore.ts`** (правка) — путь `yandex` ведёт в
  новый роут, а не в `custom:yandex`. Google остаётся как есть.
- **env**: `YANDEX_CLIENT_ID`, `YANDEX_CLIENT_SECRET` (только сервер).

## Приземление в Supabase-сессию

Как из «проверенного Яндексом email» получить сессию Supabase без пароля:

1. `supabaseAdmin.auth.admin` — ищем пользователя по email; если нет, создаём
   (`createUser`, `email_confirm: true`, в `user_metadata` кладём `yandex_id`, имя,
   `provider: 'yandex'`).
2. `supabaseAdmin.auth.admin.generateLink({ type: 'magiclink', email })` → берём
   `properties.hashed_token`.
3. Редиректим на `/auth/callback?token_hash=<hashed_token>&type=magiclink`.
4. Клиент вызывает `verifyOtp` → стандартная Supabase-сессия в localStorage.

Email — единый ключ аккаунта: если пользователь раньше входил через Google с тем же
email, он попадёт в тот же Supabase-аккаунт (кредиты сохранятся).

## Безопасность и крайние случаи

- **CSRF**: `state` в httpOnly+SameSite cookie, строгая сверка в callback.
- **Секреты**: `client_secret` и обмен токена — только server-side, в браузер не
  попадают.
- **Нет email у пользователя Яндекса** → редирект на `/auth/callback?error=...` с
  понятным текстом.
- **Ошибка обмена кода / невалидный state** → редирект на ошибку, без утечки деталей.
- **token_hash одноразовый** и короткоживущий (свойство Supabase magic-link).

## Тестирование (Vitest)

- Юнит-тесты `services/yandexOAuth.ts`: построение authorize-URL, маппинг профиля
  (`default_email`, `display_name`), обработка профиля без email — через мок `fetch`.
- Тест логики callback: валидный `state` → upsert + генерация ссылки; невалидный
  `state` → отказ (мок `supabaseAdmin`).

## Предусловие (на стороне владельца проекта)

В настройках приложения Yandex OAuth добавить **Redirect URI**:
`https://<домен>/api/auth/yandex/callback` (и локальный, если Яндекс позволяет —
обычно только не-localhost).
