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
    const res = failRedirect('Вход через Яндекс не настроен.');
    res.cookies.delete('yandex_oauth_state');
    return res;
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
