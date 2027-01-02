import { bouton, champ, formulaire, message } from '../ui/composants.js';
import { h } from '../ui/dom.js';
import { goutte } from '../ui/icones.js';

export function pageConnexion({ session, avis, surSucces }) {
  return h('main', { class: 'connexion' },
    h('div', { class: 'carte' }, goutte(),
      h('h1', {}, 'American Water Manager'),
      avis && message('alerte', avis),
      formulaire({
        champs: [
          champ({ libelle: 'Adresse e-mail', nom: 'email', type: 'email', autocomplete: 'username' }),
          champ({ libelle: 'Mot de passe', nom: 'motDePasse', type: 'password', autocomplete: 'current-password' }),
        ],
        bouton: 'Se connecter',
        enCours: 'Connexion…',
        envoyer: async ({ email, motDePasse }) => {
          await session.connecter(email, motDePasse);
          surSucces();
        },
      }),
      h('p', { class: 'aide' }, 'Mot de passe oublié ? Adressez-vous à un responsable.')));
}

/** Première connexion ou réinitialisation : aucune autre action n'est possible avant. */
export function pageNouveauMotDePasse({ session, surSucces, quitter }) {
  return h('main', { class: 'connexion' },
    h('div', { class: 'carte' }, goutte(),
      h('h1', {}, 'Choisissez votre mot de passe'),
      h('p', {}, `Bonjour ${session.compte.nom}. Votre mot de passe actuel est provisoire : remplacez-le pour continuer.`),
      formulaire({
        champs: champsNouveauMotDePasse(),
        bouton: 'Enregistrer mon mot de passe',
        envoyer: async (valeurs) => {
          await session.choisirMotDePasse(verifierConfirmation(valeurs));
          surSucces();
        },
      }),
      bouton('Se déconnecter', quitter, 'large')));
}

export const champsNouveauMotDePasse = () => [
  champ({ libelle: 'Nouveau mot de passe', nom: 'nouveau', type: 'password', autocomplete: 'new-password', minlength: 10,
    aide: 'Au moins 10 caractères, avec des lettres et des chiffres.' }),
  champ({ libelle: 'Confirmer le nouveau mot de passe', nom: 'confirmation', type: 'password', autocomplete: 'new-password' }),
];

export function verifierConfirmation({ nouveau, confirmation }) {
  if (nouveau !== confirmation) throw new Error('Les deux nouveaux mots de passe sont différents.');
  return nouveau;
}
