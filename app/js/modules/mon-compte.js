import { champ, formulaire } from '../ui/composants.js';
import { champsNouveauMotDePasse, verifierConfirmation } from './connexion.js';
import { h } from '../ui/dom.js';

export function afficher({ session }) {
  const { nom, role_libelle: role } = session.compte;
  return h('div', { class: 'etroit' },
    h('h1', {}, 'Mon compte'),
    h('section', { class: 'carte' }, h('p', {}, h('strong', {}, nom), h('br'), role)),
    h('section', { class: 'carte' },
      h('h2', {}, 'Changer mon mot de passe'),
      formulaire({
        champs: [
          champ({ libelle: 'Mot de passe actuel', nom: 'ancien', type: 'password', autocomplete: 'current-password' }),
          ...champsNouveauMotDePasse(),
        ],
        bouton: 'Changer le mot de passe',
        envoyer: async (valeurs) => {
          await session.changerMotDePasse(valeurs.ancien, verifierConfirmation(valeurs));
          return 'Mot de passe modifié.';
        },
      })));
}
