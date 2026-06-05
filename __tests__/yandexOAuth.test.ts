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
    expect(url).toContain('scope=login%3Aemail');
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

  it('бросает ошибку, если в ответе нет access_token', async () => {
    (global.fetch as ReturnType<typeof vi.fn>).mockResolvedValue({
      ok: true,
      json: async () => ({}),
    });
    await expect(
      exchangeCodeForToken({ code: 'c', clientId: 'cid', clientSecret: 'secret' }),
    ).rejects.toThrow(/no access_token/i);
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

  it('бросает ошибку при не-ok ответе профиля', async () => {
    (global.fetch as ReturnType<typeof vi.fn>).mockResolvedValue({
      ok: false,
      status: 401,
      json: async () => ({}),
    });
    await expect(fetchYandexProfile('tok')).rejects.toThrow(/profile request failed/i);
  });

  it('использует emails[0], если default_email отсутствует', async () => {
    (global.fetch as ReturnType<typeof vi.fn>).mockResolvedValue({
      ok: true,
      json: async () => ({ id: '42', emails: ['alt@yandex.ru'], login: 'alt' }),
    });
    const profile = await fetchYandexProfile('tok');
    expect(profile.email).toBe('alt@yandex.ru');
  });

  it('бросает NO_ID, если id отсутствует', async () => {
    (global.fetch as ReturnType<typeof vi.fn>).mockResolvedValue({
      ok: true,
      json: async () => ({ default_email: 'user@yandex.ru', display_name: 'Иван' }),
    });
    await expect(fetchYandexProfile('tok')).rejects.toThrow('NO_ID');
  });
});
