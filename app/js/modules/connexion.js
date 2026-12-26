import { champ, formulaire, message } from '../ui/composants.js';
import { h } from '../ui/dom.js';

export function pageConnexion({ session, avis, surSucces }) {
  return h('main', { class: 'connexion' },
    h('div', { class: 'carte' },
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
