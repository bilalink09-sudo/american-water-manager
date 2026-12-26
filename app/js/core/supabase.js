/** Crée le client Supabase à partir d'une configuration validée. */
export function creerClient(config) {
  // `supabase` est défini par app/vendor/supabase-js-*.js
  return globalThis.supabase.createClient(config.supabaseUrl, config.supabaseClePublique);
}

/** Vérifie que le service d'authentification répond et accepte la clé publiable. */
export async function serveurJoignable(config) {
  try {
    const reponse = await fetch(`${config.supabaseUrl}/auth/v1/health`, {
      headers: { apikey: config.supabaseClePublique },
      signal: AbortSignal.timeout(10_000),
    });
    return reponse.ok;
  } catch {
    return false;
  }
}
