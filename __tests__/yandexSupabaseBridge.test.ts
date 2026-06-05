import { describe, it, expect, vi, beforeEach } from 'vitest';

const { createUser, generateLink } = vi.hoisted(() => ({
  createUser: vi.fn(),
  generateLink: vi.fn(),
}));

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
    expect(generateLink).toHaveBeenCalledWith({ type: 'magiclink', email: 'user@yandex.ru' });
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

  it('опускает full_name, если имя отсутствует', async () => {
    createUser.mockResolvedValue({ data: { user: { id: 'u1' } }, error: null });
    await ensureUserAndCreateMagicToken({ email: 'no-name@yandex.ru', yandexId: '7', name: null });
    expect(createUser).toHaveBeenCalledWith({
      email: 'no-name@yandex.ru',
      email_confirm: true,
      user_metadata: { yandex_id: '7', full_name: undefined, provider: 'yandex' },
    });
  });
});
