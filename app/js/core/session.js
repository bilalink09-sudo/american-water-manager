import { avecDelai, reseau } from '../offline/reseau.js';
import { lectures } from '../offline/stockage.js';
import { appeler, donneesGardees, ErreurApi } from './supabase.js';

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
export function creerSession(client, cle) {
  let compte = null;
  let motif = null; // raison d'une fermeture décidée par l'application
  let fermeture = () => {};

  function identifiantLocal() {
    try { return JSON.parse(localStorage.getItem(cle))?.user?.id ?? null; } catch { return null; }
  }
  function fermer() {
    const raison = motif;
    motif = null;
    donneesGardees.definirProprietaire(null);
    lectures.vider();
    setTimeout(() => fermeture(raison), 0);
  }

  async function charger() {
    // Hors connexion, un jeton expiré ne peut pas être renouvelé : la session locale suffit pour consulter.
    // Toute écriture sera de nouveau contrôlée par le serveur.
    if (!reseau.horsLigne) {
      const { data, error } = await avecDelai(client.auth.getSession(), 8000).catch(() => ({ error: { name: 'AuthRetryableFetchError' } }));
      if (error?.name === 'AuthRetryableFetchError') reseau.signalerCoupure();
      else if (!data.session) return (compte = null);
    }
    const id = identifiantLocal();
    if (!id) return (compte = null);
    donneesGardees.definirProprietaire(id);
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
    if (!reseau.horsLigne) await avecDelai(client.auth.signOut({ scope: 'local' }), 8000).catch(() => {});
    if (identifiantLocal()) { // sans réseau, la bibliothèque peut garder une session expirée
      localStorage.removeItem(cle);
      fermer();
    }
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
      fermeture = action;
      client.auth.onAuthStateChange((evenement) => { if (evenement === 'SIGNED_OUT') fermer(); });
    },
  };
}
