import { champ, formulaire, message } from '../ui/composants.js';
import { h } from '../ui/dom.js';

export async function afficher(outils) {
  const [d] = await outils.lire(outils.client.from('depot').select('name, address, phone, legal, footer'));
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
    h('p', { class: 'aide' }, 'Les reçus déjà émis, s’ils sont réimprimés, portent les nouvelles coordonnées. Le format du papier se choisit sur chaque appareil, dans la fenêtre du reçu.'));
}
