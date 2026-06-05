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
    scope: 'login:email',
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

  const yandexId = data.id;
  if (!yandexId) {
    throw new Error('NO_ID');
  }

  return {
    email,
    yandexId,
    name: data.display_name ?? data.real_name ?? data.login ?? null,
  };
}
