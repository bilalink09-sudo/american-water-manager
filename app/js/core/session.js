import { appeler, ErreurApi } from './supabase.js';

const REFUS_CONNEXION = {
  invalid_credentials: 'Adresse e-mail ou mot de passe incorrect.',
  over_request_rate_limit: 'Trop de tentatives. Patientez quelques minutes.',
  weak_password: 'Mot de passe trop simple : au moins 10 caractères, avec des lettres et des chiffres.',
  same_password: 'Choisissez un mot de passe différent de l’ancien.',
};

function traduireAuth(erreur) {
  if (erreur.name === 'AuthRetryableFetchError') return new ErreurApi('Serveur injoignable. Vérifiez votre connexion Internet.', 'reseau');
  return new ErreurApi(REFUS_CONNEXION[erreur.code] ?? 'L’opération a été refusée. Réessayez.', erreur.code);
}

/** Session de l'utilisateur. Le rôle vient toujours de la base, jamais du jeton. */
export function creerSession(client) {
  let compte = null;

  async function charger() {
    const { data } = await client.auth.getSession();
    if (!data.session) return (compte = null);
    const lu = await appeler(client, 'ma_session');
    if (!lu?.actif) {
      await quitter();
      throw new ErreurApi(lu ? 'Votre compte est désactivé. Adressez-vous à un responsable.'
        : 'Aucun accès n’est associé à ce compte. Adressez-vous à un responsable.', 'compte_inactif');
    }
    return (compte = lu);
  }

  // « local » : ferme la session de cet appareil, même sans réseau.
  async function quitter() {
    compte = null;
    await client.auth.signOut({ scope: 'local' });
  }

  return {
    get compte() { return compte; },
    charger,
    quitter,
    async connecter(email, motDePasse) {
      const { error } = await client.auth.signInWithPassword({ email: email.trim(), password: motDePasse });
      if (error) throw traduireAuth(error);
      await charger();
      await appeler(client, 'signaler_connexion').catch(() => {}); // ne doit pas empêcher de travailler
    },
    async changerMotDePasse(ancien, nouveau) {
      const { data, error } = await client.auth.getUser();
      if (error) throw traduireAuth(error);
      // Vérifie l'ancien : un appareil laissé ouvert ne suffit pas à voler le compte.
      const verification = await client.auth.signInWithPassword({ email: data.user.email, password: ancien });
      if (verification.error) {
        throw verification.error.code === 'invalid_credentials'
          ? new ErreurApi('Le mot de passe actuel est incorrect.', 'invalid_credentials') : traduireAuth(verification.error);
      }
      const modification = await client.auth.updateUser({ password: nouveau });
      if (modification.error) throw traduireAuth(modification.error);
    },
    /** Prévient quand la session disparaît (expiration, déconnexion dans un autre onglet). */
    surFermeture(action) {
      client.auth.onAuthStateChange((evenement) => {
        if (evenement === 'SIGNED_OUT') setTimeout(action, 0);
      });
    },
  };
}
