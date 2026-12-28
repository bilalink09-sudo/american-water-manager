import { bouton, champ, formulaire, message } from '../ui/composants.js';
import { champsNouveauMotDePasse, verifierConfirmation } from './connexion.js';
import { h } from '../ui/dom.js';

function synchronisation({ file, reseau }) {
  const texte = h('div', { 'aria-live': 'polite' });
  const dessiner = async () => {
    const etat = await file.resumer().catch(() => null);
    texte.replaceChildren(reseau.horsLigne ? message('alerte', 'Hors connexion. Vous pouvez consulter les dernières données et vendre au comptant si votre caisse a été ouverte aujourd’hui.')
      : !etat ? message('alerte', 'Cet appareil ne permet pas de garder des ventes hors connexion.')
        : etat.attente + etat.refusees > 0 ? message('alerte', `${etat.attente} vente(s) en attente, ${etat.refusees} refusée(s). Le détail est dans la page Ventes.`)
          : message('succes', 'Tout est synchronisé.'));
  };
  dessiner();
  return h('section', { class: 'carte' }, h('h2', {}, 'Synchronisation'), texte,
    bouton('Vérifier maintenant', async () => { await reseau.verifier(); await file.synchroniser(); await dessiner(); }, 'petit'));
}

export function afficher(outils) {
  const { session } = outils;
  const { nom, role_libelle: role } = session.compte;
  return h('div', { class: 'etroit' },
    h('h1', {}, 'Mon compte'),
    h('section', { class: 'carte' }, h('p', {}, h('strong', {}, nom), h('br'), role)),
    synchronisation(outils),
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
