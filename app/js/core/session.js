import { appeler, ErreurApi } from './supabase.js';

const REFUS_CONNEXION = {
  invalid_credentials: 'Adresse e-mail ou mot de passe incorrect.',
  over_request_rate_limit: 'Trop de tentatives. Patientez quelques minutes.',
  weak_password: 'Mot de passe trop simple : au moins 10 caractères, avec des lettres et des chiffres.',
  session_not_found: 'Votre session a expiré. Déconnectez-vous puis reconnectez-vous.',
  same_password: 'Choisissez un mot de passe différent de l’ancien.',
};

function traduireAuth(erreur) {
  if (erreur.name === 'AuthRetryableFetchError') return new ErreurApi('Serveur injoignable. Vérifiez votre connexion Internet.', 'reseau');
  return new ErreurApi(REFUS_CONNEXION[erreur.code] ?? 'L’opération a été refusée. Réessayez.', erreur.code);
}

/** Session de l'utilisateur. Le rôle vient toujours de la base, jamais du jeton. */
export function creerSession(client) {
  let compte = null;
  let motif = null; // raison d'une fermeture décidée par l'application

  async function charger() {
    const { data } = await client.auth.getSession();
    if (!data.session) return (compte = null);
    const lu = await appeler(client, 'ma_session');
    if (!lu?.actif) {
      motif = lu ? 'Votre compte est désactivé. Adressez-vous à un responsable.'
        : 'Aucun accès n’est associé à ce compte. Adressez-vous à un responsable.';
      const erreur = new ErreurApi(motif, 'compte_inactif');
      await quitter();
      throw erreur;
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
      if (compte.mot_de_passe_provisoire) return;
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
    /** Première connexion : remplace le mot de passe provisoire ; la base vérifie qu'il a changé. */
    async choisirMotDePasse(nouveau) {
      const { error } = await client.auth.updateUser({ password: nouveau });
      // « same_password » après une coupure peut signifier que le changement est déjà fait : la base tranche.
      if (error && error.code !== 'same_password') throw traduireAuth(error);
      await appeler(client, 'confirmer_mot_de_passe');
      await charger();
    },
    /** Prévient quand la session disparaît (expiration, autre onglet, compte désactivé), avec le motif connu. */
    surFermeture(action) {
      client.auth.onAuthStateChange((evenement) => {
        if (evenement !== 'SIGNED_OUT') return;
        const raison = motif;
        motif = null;
        setTimeout(() => action(raison), 0);
      });
    },
  };
}
