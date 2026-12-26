import { journaliserErreur } from './journal.js';

/** Erreur dont le message peut être montré à l'utilisateur. */
export class ErreurApi extends Error {
  constructor(message, code) {
    super(message);
    this.code = code;
  }
}

/** Crée le client Supabase à partir d'une configuration validée. */
export function creerClient(config) {
  // `supabase` est défini par app/vendor/supabase-js-*.js
  return globalThis.supabase.createClient(config.supabaseUrl, config.supabaseClePublique);
}

/** Transforme une erreur de l'API : seuls nos propres messages sont affichés tels quels. */
export function traduireErreur(erreur, statut) {
  if (!statut) return new ErreurApi('Serveur injoignable. Vérifiez votre connexion Internet.', 'reseau');
  if (erreur.code === 'P0001' || (erreur.code === '42501' && erreur.details === 'acces_refuse')) {
    return new ErreurApi(erreur.message, erreur.details);
  }
  if (statut === 401) return new ErreurApi('Votre session a expiré. Reconnectez-vous.', 'session_expiree');
  if (erreur.code === '42501') return new ErreurApi('Vous n’avez pas accès à ces informations.', 'acces_refuse');
  return new ErreurApi('Une erreur inattendue est survenue. Réessayez ou prévenez un responsable.', 'inattendue');
}

/** Appelle une fonction PostgreSQL et renvoie son résultat, ou lève une ErreurApi. */
export async function appeler(client, fonction, arguments_ = {}) {
  const { data, error, status } = await client.rpc(fonction, arguments_);
  if (!error) return data;
  const traduite = traduireErreur(error, status);
  if (traduite.code === 'inattendue') journaliserErreur(`api.${fonction}`, { code: error.code, message: error.message, statut: status });
  throw traduite;
}
