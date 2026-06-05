# Yandex login setup (собственный server-side OAuth-мост)

> Историческая справка: ранее вход через Яндекс пытались сделать через Supabase
> custom OAuth provider (`custom:yandex`). Этот путь не заработал, потому что
> Яндекс не является стандартным OIDC-провайдером, а хостинговый Supabase Auth
> его не поддерживает. Текущая реализация — собственный OAuth-мост на наших
> серверных роутах, завершающийся обычной сессией Supabase.

## Как это работает

```
Кнопка «Войти через Яндекс»
  → GET /api/auth/yandex/start      (генерит state, ставит httpOnly-cookie, редирект на Яндекс)
  → oauth.yandex.ru/authorize       (пользователь логинится)
  → GET /api/auth/yandex/callback   (проверка state, code→token, профиль,
                                      supabaseAdmin создаёт/находит юзера по email,
                                      генерит magic-link token_hash)
  → /auth/callback?token_hash&type  (клиент вызывает verifyOtp → сессия Supabase)
```

Ключ идентификации аккаунта — **email**: вход через Яндекс с тем же email, что и
существующий Google-аккаунт, переиспользует тот же аккаунт Supabase.

Связанные файлы:
- `services/yandexOAuth.ts` — построение authorize-URL, обмен кода на токен, профиль
- `services/yandexSupabaseBridge.ts` — создание/поиск пользователя + magic-link токен
- `app/api/auth/yandex/start/route.ts`, `app/api/auth/yandex/callback/route.ts`
- `app/auth/callback/page.tsx` — `verifyOtp` по `token_hash`
- `components/AuthButton.tsx`, `services/authService.ts` (`startYandexLogin`)

## Переменные окружения

```env
YANDEX_CLIENT_ID=        # client id приложения Yandex OAuth
YANDEX_CLIENT_SECRET=    # client secret (только сервер, не уходит в браузер)
```

Также используются уже существующие:
- `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` — серверный admin-клиент Supabase
- `NEXT_PUBLIC_SITE_URL` — из него строятся `redirect_uri` и финальные редиректы

## Пошаговая настройка

### 1) Приложение в Yandex OAuth

В консоли Yandex OAuth:

1. Создать приложение (платформа `Веб-сервисы`).
2. Выдать право **«Доступ к адресу электронной почты»** (`login:email`). Без него
   профиль придёт без email, и вход завершится ошибкой `NO_EMAIL`.
3. Добавить **Redirect URI**: `<NEXT_PUBLIC_SITE_URL>/api/auth/yandex/callback`.

Заметки из документации Яндекса:
- redirect URI должен совпадать точно;
- **localhost в redirect URI использовать нельзя** — для локального теста нужен
  публичный https-адрес (туннель, напр. ngrok/cloudflared), его же прописать в
  `NEXT_PUBLIC_SITE_URL`.

Запрос авторизации явно передаёт `scope=login:email`, но право всё равно должно
быть выдано в настройках приложения.

### 2) Supabase

1. Authentication → Providers: провайдер **Email** включён (нужно для
   `verifyOtp` по magic-link). Если у вас уже работают magic-link — всё готово.
2. Authentication → URL Configuration: `<NEXT_PUBLIC_SITE_URL>/auth/callback`
   присутствует в списке разрешённых Redirect URLs.

Отдельная настройка провайдера для Яндекса в Supabase **не требуется** — мост не
использует Supabase OAuth для Яндекса.

### 3) База данных

Дополнительных миграций не нужно. Существующий триггер `on_auth_user_created`
(`supabase/migrations/20260402_cabinet_support.sql`) автоматически создаёт профиль
в `public.users` при появлении пользователя в `auth.users`; `full_name`
подтягивается из `user_metadata`, который заполняет мост. Кредиты создаются лениво.
Онбординг Яндекс-пользователя идентичен Google.

## Проверка

1. Запустить приложение, открыть модалку входа.
2. Нажать `Войти через Яндекс` → редирект на `oauth.yandex.ru`.
3. Подтвердить вход в Яндексе.
4. Вернуться на `/auth/callback`, увидеть «Успешный вход!», затем редирект на
   сохранённый путь или `/generator`.
5. Проверить, что в Supabase появился/найден пользователь с этим email, а кабинет
   и кредиты доступны.

## Troubleshooting

- **«У аккаунта Яндекса нет доступного email» / `NO_EMAIL`**
  - Приложению Яндекса не выдано право на email. Включите «Доступ к адресу
    электронной почты».

- **«Ошибка авторизации Яндекса. Повторите вход.»**
  - Несовпадение/отсутствие `state` (CSRF-cookie). Часто из-за того, что cookie не
    дожила (другой домен/протокол) — проверьте `NEXT_PUBLIC_SITE_URL` и https.

- **Redirect mismatch на стороне Яндекса**
  - Точное совпадение `<NEXT_PUBLIC_SITE_URL>/api/auth/yandex/callback` с Redirect
    URI в настройках приложения Яндекса.

- **«Не удалось войти через Яндекс. Попробуйте ещё раз.»**
  - Общая ошибка обмена кода/профиля или генерации сессии. Проверьте
    `YANDEX_CLIENT_ID/SECRET` и серверные `SUPABASE_*`.
