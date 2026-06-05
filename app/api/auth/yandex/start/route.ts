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
