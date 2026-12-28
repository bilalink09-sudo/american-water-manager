import { bouton, champ, confirmer, etiquette, formulaire, message, recapitulatif } from '../ui/composants.js';
import { h } from '../ui/dom.js';

async function basculerRemboursements(outils, accordee) {
  const fait = await confirmer({
    titre: accordee ? 'Retirer cette autorisation ?' : 'Autoriser les vendeurs à encaisser les remboursements ?',
    contenu: h('p', {}, accordee ? 'Les vendeurs ne pourront plus encaisser de remboursement. Ceux déjà enregistrés sont conservés.'
      : 'Tous les vendeurs pourront recevoir l’argent d’un crédit, y compris d’un client servi par un autre vendeur. La somme entre dans leur caisse. L’annulation reste réservée aux responsables.'),
    bouton: accordee ? 'Retirer l’autorisation' : 'Autoriser',
    envoyer: () => outils.appeler('definir_permission', { p_role: 'seller', p_permission: 'remboursement.encaisser', p_granted: !accordee }),
  });
  if (fait) await outils.recharger(accordee ? 'Autorisation retirée.' : 'Autorisation accordée.');
}

export async function afficher(outils) {
  const { client, lire } = outils;
  const [[d], [permission]] = await Promise.all([lire(client.from('depot').select('name, address, phone, legal, footer')),
    lire(client.from('role_permissions').select('granted').eq('role', 'seller').eq('permission', 'remboursement.encaisser'))]);
  return h('div', { class: 'etroit' }, h('h1', {}, 'Paramètres'),
    (!d.address || !d.phone) && message('alerte', 'Les coordonnées du dépôt sont incomplètes : elles manqueront sur les reçus.'),
    h('section', { class: 'carte' }, h('h2', {}, 'Coordonnées imprimées sur les reçus'),
      formulaire({
        champs: [
          champ({ libelle: 'Nom du dépôt', nom: 'nom', minlength: 2, maxlength: 120, valeur: d.name }),
          champ({ libelle: 'Adresse', nom: 'adresse', maxlength: 200, facultatif: true, valeur: d.address }),
          champ({ libelle: 'Téléphone', nom: 'telephone', type: 'tel', maxlength: 60, facultatif: true, valeur: d.phone }),
          champ({ libelle: 'Mentions légales', nom: 'legal', maxlength: 300, facultatif: true, valeur: d.legal, aide: 'Par exemple RCCM, identification nationale, numéro d’impôt.' }),
          champ({ libelle: 'Message en bas du reçu', nom: 'pied', maxlength: 200, facultatif: true, valeur: d.footer }),
        ],
        bouton: 'Enregistrer',
        envoyer: async (v) => {
          await outils.appeler('enregistrer_depot', { p_name: v.nom, p_address: v.adresse, p_phone: v.telephone, p_legal: v.legal, p_footer: v.pied });
          await outils.recharger('Coordonnées enregistrées.');
        },
      })),
    h('p', { class: 'aide' }, 'Les reçus déjà émis, s’ils sont réimprimés, portent les nouvelles coordonnées. Le format du papier se choisit sur chaque appareil, dans la fenêtre du reçu.'),
    h('section', { class: 'carte' }, h('h2', {}, 'Permissions des vendeurs'),
      h('p', {}, 'Encaisser les remboursements de crédits : ', permission.granted ? etiquette('succes', 'Autorisé') : etiquette('neutre', 'Non autorisé')),
      bouton(permission.granted ? 'Retirer l’autorisation' : 'Autoriser les vendeurs', () => basculerRemboursements(outils, permission.granted))),
    h('section', { class: 'carte' }, h('h2', {}, 'Réglages fixes'),
      recapitulatif([['Application', 'American Water Manager'], ['Devises', 'FC et USD, toujours séparées'], ['Fuseau horaire', 'Kinshasa (UTC+1)']]),
      h('p', {}, h('a', { href: '#/produits' }, 'Produits et prix'), ' · ', h('a', { href: '#/utilisateurs' }, 'Utilisateurs'))));
}
