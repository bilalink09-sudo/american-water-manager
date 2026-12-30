// Commerciaux de terrain : paquets écoulés et bouteilles de bonus. Le serveur calcule ce qui est dû.
import { formaterDate, lireQuantite } from '../core/formats.js';
import { bouton, champ, confirmer, etiquette, indicateur, listePaginee, quantite, recapitulatif, tableau } from '../ui/composants.js';
import { h } from '../ui/dom.js';
import { modifierClient } from './choix-client.js';
import { zonePeriode } from './choix-periode.js';

const compte = (n, mot) => `${n} ${mot}${Math.abs(n) > 1 ? 's' : ''}`;
const somme = (lignes, cle) => lignes.reduce((n, l) => n + l[cle], 0);

async function remettre(outils, operation, c) {
  const saisie = quantite({ libelle: 'Bouteilles remises', nom: 'bouteilles', valeur: String(c.disponible) });
  let resultat;
  const fait = await confirmer({
    titre: 'Remettre un bonus',
    contenu: recapitulatif([['Commercial', c.nom], ['Produit', c.produit], ['Bonus disponible', compte(c.disponible, 'bouteille')]]),
    champs: [saisie], bouton: 'Enregistrer la remise',
    envoyer: async (v) => {
      const n = lireQuantite(v.bouteilles);
      if (n === 0) throw new Error('Indiquez le nombre de bouteilles remises.');
      if (n > c.disponible) throw new Error(`Bonus disponible : ${compte(c.disponible, 'bouteille')}.`);
      resultat = await operation({ p_customer_id: c.id, p_product_id: c.produit_id, p_bottles: n });
    },
  });
  if (fait) await outils.recharger(`Bonus ${resultat.reference} remis à ${c.nom} : ${compte(resultat.bouteilles, 'bouteille')}.`);
}

async function annuler(outils, b) {
  const operation = outils.operation('annuler_bonus');
  const fait = await confirmer({
    titre: `Annuler le bonus ${b.reference} ?`,
    contenu: h('p', {}, h('strong', {}, compte(b.bottles, 'bouteille')), ' reviendront dans le stock et dans le bonus disponible.'),
    champs: [champ({ libelle: 'Motif', nom: 'motif', minlength: 3 })],
    bouton: 'Annuler la remise',
    envoyer: (v) => operation({ p_bonus_id: b.id, p_reason: v.motif }),
  });
  if (fait) await outils.recharger(`Bonus ${b.reference} annulé.`);
}

export async function afficher(outils) {
  const { client, lire, session } = outils;
  const responsable = session.compte.role !== 'seller';
  const remise = outils.operation('remettre_bonus'); // partagée : rouvrir la fenêtre après une coupure ne compte pas deux fois
  const [bilan, historique] = await Promise.all([
    zonePeriode('cette-semaine', async (du, au) => {
      const lignes = await outils.appeler('lister_commerciaux', { p_du: du, p_au: au });
      const plusieurs = new Set(lignes.map((l) => l.produit_id)).size > 1;
      return h('div', {},
        h('div', { class: 'indicateurs' },
          indicateur({ titre: 'Paquets écoulés', valeurs: [compte(somme(lignes, 'paquets'), 'paquet')], aide: 'Pris par les commerciaux sur la période, payés ou non.' }),
          indicateur({ titre: 'Bonus remis', valeurs: [compte(somme(lignes, 'remises'), 'bouteille')], aide: 'Bouteilles données sur la période.' }),
          indicateur({ titre: 'Bonus à remettre', valeurs: [compte(somme(lignes.filter((l) => l.disponible > 0), 'disponible'), 'bouteille')], aide: 'Gagnées et pas encore retirées, à ce jour.' })),
        tableau({
          titre: 'Commerciaux', vide: 'Aucun commercial déclaré.', lignes,
          colonnes: [
            { titre: 'Nom', valeur: (c) => h('span', {}, h('a', { href: `#/clients/${c.id}` }, c.nom), !c.actif && ' ', !c.actif && etiquette('neutre', 'N’est plus commercial')) },
            plusieurs && { titre: 'Produit', valeur: (c) => c.produit },
            { titre: 'Paquets (période)', nombre: true, valeur: (c) => String(c.paquets) },
            { titre: 'Bonus remis (période)', nombre: true, valeur: (c) => compte(c.remises, 'bouteille') },
            { titre: 'À remettre', nombre: true, valeur: (c) => (c.disponible < 0 ? `${compte(-c.disponible, 'bouteille')} en trop, à déduire` : compte(c.disponible, 'bouteille')) },
            { titre: 'En attente de paiement', nombre: true, valeur: (c) => compte(c.en_attente, 'bouteille') },
            { titre: 'Action', valeur: (c) => (c.disponible > 0 ? bouton('Remettre', () => remettre(outils, remise, c), 'petit') : '—') },
          ].filter(Boolean),
          pied: h('p', { class: 'aide' }, 'Une bouteille gagnée par paquet payé. « À remettre » et « En attente » sont calculés à ce jour.'),
        }));
    }),
    listePaginee({
      titre: responsable ? 'Bonus remis' : 'Bonus que j’ai remis', vide: 'Aucun bonus remis.',
      charger: (debut, nombre) => lire(client.from('bonus_deliveries')
        .select('id, reference, bottles, delivered_at, cancelled_at, cancel_reason, customers(name), products(name), profiles!delivered_by(full_name)')
        .order('delivered_at', { ascending: false }).order('id').range(debut, debut + nombre - 1)),
      colonnes: [
        { titre: 'Référence', valeur: (b) => b.reference },
        { titre: 'Date', valeur: (b) => formaterDate(b.delivered_at) },
        { titre: 'Commercial', valeur: (b) => b.customers.name },
        { titre: 'Quantité', nombre: true, valeur: (b) => compte(b.bottles, 'bouteille') },
        responsable && { titre: 'Remis par', valeur: (b) => b.profiles.full_name },
        { titre: 'État', valeur: (b) => (b.cancelled_at ? h('span', {}, etiquette('erreur', 'Annulé'), ' ', h('small', {}, b.cancel_reason)) : etiquette('succes', 'Remis')) },
        responsable && { titre: 'Action', valeur: (b) => (b.cancelled_at ? '—' : bouton('Annuler', () => annuler(outils, b), 'petit')) },
      ].filter(Boolean),
    }),
  ]);
  return h('div', {},
    h('div', { class: 'entete-page' }, h('h1', {}, 'Commerciaux et bonus'), responsable && bouton('Nouveau commercial', async () => {
      const nouveau = await modifierClient(outils, null, undefined, (id) => outils.appeler('definir_commercial', { p_customer_id: id, p_commercial: true }));
      if (nouveau) await outils.recharger(`${nouveau.nom} est enregistré comme commercial.`);
    })),
    bilan, historique);
}
