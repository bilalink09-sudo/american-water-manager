import { champ, formulaire } from '../ui/composants.js';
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
          champ({ libelle: 'Nouveau mot de passe', nom: 'nouveau', type: 'password', autocomplete: 'new-password', minlength: 10,
            aide: 'Au moins 10 caractères, avec des lettres et des chiffres.' }),
          champ({ libelle: 'Confirmer le nouveau mot de passe', nom: 'confirmation', type: 'password', autocomplete: 'new-password' }),
        ],
        bouton: 'Changer le mot de passe',
        envoyer: async ({ ancien, nouveau, confirmation }) => {
          if (nouveau !== confirmation) throw new Error('Les deux nouveaux mots de passe sont différents.');
          await session.changerMotDePasse(ancien, nouveau);
          return 'Mot de passe modifié.';
        },
      })));
}
