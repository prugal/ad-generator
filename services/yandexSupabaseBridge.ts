import { supabaseAdmin } from './supabaseAdmin';
import type { YandexProfile } from './yandexOAuth';

const ALREADY_REGISTERED = /already.*registered|already exists/i;

export async function ensureUserAndCreateMagicToken(profile: YandexProfile): Promise<string> {
  const { error: createError } = await supabaseAdmin.auth.admin.createUser({
    email: profile.email,
    email_confirm: true,
    user_metadata: {
      yandex_id: profile.yandexId,
      full_name: profile.name ?? undefined,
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
