import { retenirHeure } from '../offline/horloge.js';
import { avecDelai, reseau } from '../offline/reseau.js';
import { lectures } from '../offline/stockage.js';
import { journaliserErreur } from './journal.js';

const DELAI_LECTURE = 15_000;
const DELAI_ECRITURE = 30_000;

/** Erreur dont le message peut être montré à l'utilisateur. */
export class ErreurApi extends Error {
  constructor(message, code) {
    super(message);
    this.code = code;
  }
}

export const cleSession = (config) => `sb-${new URL(config.supabaseUrl).hostname.split('.')[0]}-auth-token`;

/** Crée le client Supabase à partir d'une configuration validée. */
export function creerClient(config) {
  // `supabase` est défini par app/vendor/supabase-js-*.js
  return globalThis.supabase.createClient(config.supabaseUrl, config.supabaseClePublique, { auth: { storageKey: cleSession(config) } });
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

/** Exécute une requête ; une coupure ou un délai dépassé fait passer l'application hors connexion. */
async function executer(requete, delai, evenement) {
  let reponse;
  try { reponse = await avecDelai(requete, delai); } catch { reponse = { error: {}, status: 0 }; }
  const { data, error, status } = reponse;
  if (!error) return data;
  const traduite = traduireErreur(error, status);
  if (traduite.code === 'reseau') reseau.signalerCoupure();
  if (traduite.code === 'inattendue') journaliserErreur(evenement, { code: error.code, message: error.message, statut: status });
  throw traduite;
}

// ------------------------------------------------------------ lectures gardées sur l'appareil

// Seulement ce qui sert à vendre et à consulter : ni audit, ni utilisateurs, ni coûts d'achat, ni dépenses.
const TABLES = ['products', 'price_history', 'cash_accounts', 'cash_sessions', 'sales', 'payments', 'credits', 'depot', 'refused_sales', 'role_permissions'];
const FONCTIONS = ['ma_session', 'tableau_de_bord', 'lister_clients', 'resumer_session'];

let proprietaire = null; // identifiant du compte à qui appartiennent les lectures
let plusAncienne = null; // date de la plus ancienne donnée gardée montrée sur la page
export const donneesGardees = {
  get date() { return plusAncienne; },
  recommencer() { plusAncienne = null; },
  definirProprietaire(id) { proprietaire = id; },
};

async function lireAvecCopie(cle, gardable, executerRequete) {
  if (!reseau.horsLigne || !gardable) {
    if (reseau.horsLigne && !await reseau.verifier()) throw new ErreurApi('Ces informations ne sont pas disponibles hors connexion.', 'hors_ligne');
    try {
      const donnees = await executerRequete();
      if (gardable && proprietaire) lectures.garder(proprietaire, cle, donnees);
      return donnees;
    } catch (erreur) {
      if (erreur.code !== 'reseau' || !gardable) throw erreur;
    }
  }
  const copie = proprietaire && await lectures.retrouver(proprietaire, cle);
  if (copie) {
    plusAncienne = Math.min(plusAncienne ?? copie.date, copie.date);
    return copie.donnees;
  }
  if (await reseau.verifier()) return executerRequete();
  throw new ErreurApi('Serveur injoignable, et ces informations n’ont pas été gardées sur cet appareil.', 'hors_ligne');
}

/** Appelle une fonction PostgreSQL et renvoie son résultat, ou lève une ErreurApi. */
export async function appeler(client, fonction, arguments_ = {}) {
  if (FONCTIONS.includes(fonction)) {
    return lireAvecCopie(`${fonction} ${JSON.stringify(arguments_)}`, true, async () => {
      const donnees = await executer(client.rpc(fonction, arguments_), DELAI_LECTURE, `api.${fonction}`);
      if (fonction === 'ma_session' && donnees) retenirHeure(donnees.heure);
      return donnees;
    });
  }
  if (reseau.horsLigne && !await reseau.verifier()) throw new ErreurApi('Cette action exige une connexion Internet. Rien n’a été envoyé.', 'hors_ligne');
  return executer(client.rpc(fonction, arguments_), DELAI_ECRITURE, `api.${fonction}`);
}

/** Exécute une lecture supabase-js (`client.from(…)…`) et renvoie les lignes, ou lève une ErreurApi. */
export async function lire(requete) {
  const adresse = new URL(requete.url);
  const cle = `${adresse.pathname.split('/').at(-1)}${decodeURIComponent(adresse.search)}`;
  return lireAvecCopie(cle, TABLES.includes(adresse.pathname.split('/').at(-1)), () => executer(requete, DELAI_LECTURE, 'api.lecture'));
}

/** Appelle la fonction serveur de gestion des comptes. */
export async function gererComptes(client, demande) {
  const { data, error } = await client.functions.invoke('comptes', { body: demande });
  if (!error) return data;
  const corps = await error.context?.json?.().catch(() => null);
  throw new ErreurApi(corps?.erreur ?? 'Service des comptes injoignable. Réessayez.', 'comptes');
}

/**
 * Prépare une opération à ne jamais compter deux fois. Un nouvel essai identique
 * réutilise la même clé ; le serveur renvoie alors le premier résultat.
 */
export function creerOperation(client, fonction) {
  let enAttente = null;
  return async (arguments_) => {
    const contenu = JSON.stringify(arguments_);
    if (enAttente?.contenu !== contenu) enAttente = { contenu, cle: crypto.randomUUID() };
    try {
      const resultat = await appeler(client, fonction, { p_cle: enAttente.cle, ...arguments_ });
      enAttente = null;
      return resultat;
    } catch (erreur) {
      if (erreur.code === 'reseau') enAttente.envoyee = true;
      if (['reseau', 'hors_ligne'].includes(erreur.code)) {
        const coupure = enAttente.envoyee
          ? new ErreurApi('Connexion interrompue : l’opération a peut-être été enregistrée. Réessayez sans rien modifier, elle ne sera pas comptée deux fois.', 'reseau') : erreur;
        coupure.cle = enAttente.cle; // permet de reprendre la même opération plus tard
        throw coupure;
      }
      throw erreur;
    }
  };
}
