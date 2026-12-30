import { formaterDate, formaterStock, lireQuantite } from '../core/formats.js';
import { bouton, champ, confirmer, formulaire, indicateur, listePaginee, message, quantite, recapitulatif } from '../ui/composants.js';
import { h } from '../ui/dom.js';

const TYPES = {
  purchase: 'Approvisionnement', purchase_cancel: 'Approvisionnement annulé', sale: 'Vente', sale_cancel: 'Vente annulée',
  breakage: 'Casse', loss: 'Perte', inventory: 'Inventaire', bonus: 'Bonus remis', bonus_cancel: 'Bonus annulé',
};

const signe = (n, parPaquet) => `${n > 0 ? '+' : '−'} ${formaterStock(Math.abs(n), parPaquet)}`;

function formulaireAjustement({ operation, recharger }, soldes) {
  const ajuster = operation('ajuster_stock');
  const inventorier = operation('inventorier_stock');
  return h('section', { class: 'carte' },
    h('h2', {}, 'Corriger le stock'),
    formulaire({
      champs: [h('div', { class: 'colonnes' },
        champ({ libelle: 'Produit', nom: 'produit', options: soldes.map((s) => [s.products.id, s.products.name]) }),
        champ({ libelle: 'Raison', nom: 'type', options: [['inventory', 'Inventaire (quantité comptée)'], ['breakage', 'Casse (quantité perdue)'], ['loss', 'Perte (quantité perdue)']] }),
        quantite({ libelle: 'Paquets', nom: 'paquets', facultatif: true }),
        quantite({ libelle: 'Bouteilles', nom: 'bouteilles', facultatif: true })),
      champ({ libelle: 'Motif', nom: 'motif', minlength: 3 })],
      bouton: 'Vérifier la correction',
      envoyer: async (v) => {
        // Jamais de zéro implicite : un inventaire oublié viderait le stock.
        if (!v.paquets.trim() && !v.bouteilles.trim()) throw new Error('Indiquez la quantité, en paquets ou en bouteilles.');
        const solde = soldes.find((s) => s.products.id === v.produit);
        const parPaquet = solde.products.bottles_per_pack;
        const saisi = lireQuantite(v.paquets) * parPaquet + lireQuantite(v.bouteilles);
        const inventaire = v.type === 'inventory';
        if (!inventaire && saisi === 0) throw new Error('Indiquez la quantité perdue.');
        const delta = inventaire ? saisi - solde.bottles : -saisi;
        const fait = await confirmer({
          titre: 'Confirmer la correction du stock',
          contenu: recapitulatif([
            ['Raison', TYPES[v.type]],
            ['Stock actuel', formaterStock(solde.bottles, parPaquet)],
            ['Écart', delta === 0 ? 'Aucun' : signe(delta, parPaquet)],
            solde.bottles + delta >= 0 && ['Nouveau stock', formaterStock(solde.bottles + delta, parPaquet)],
          ]),
          bouton: 'Enregistrer',
          envoyer: () => (inventaire
            ? inventorier({ p_product_id: v.produit, p_counted: saisi, p_expected: solde.bottles, p_reason: v.motif })
            : ajuster({ p_product_id: v.produit, p_type: v.type, p_delta: delta, p_reason: v.motif })),
        });
        if (fait) await recharger('Correction du stock enregistrée.');
      },
    }));
}

function controleCoherence({ appeler }) {
  const resultat = h('div', {});
  return h('section', { class: 'carte' },
    h('h2', {}, 'Contrôle de cohérence'),
    h('p', { class: 'aide' }, 'Recalcule le stock, les caisses et les dettes à partir de toutes les opérations enregistrées.'),
    resultat,
    bouton('Lancer le contrôle', async () => {
      resultat.replaceChildren();
      try {
        const anomalies = await appeler('controler_coherence');
        resultat.replaceChildren(anomalies.length === 0 ? message('succes', 'Tout concorde.')
          : message('erreur', `${anomalies.length} anomalie(s) : ${anomalies.map((a) => `${a.controle} (attendu ${a.attendu}, constaté ${a.constate})`).join(' ; ')}. Prévenez le support.`));
      } catch (erreur) {
        resultat.replaceChildren(message('erreur', erreur.message));
      }
    }));
}

export async function afficher(outils) {
  const { client, lire, session } = outils;
  const soldes = (await lire(client.from('stock_balances').select('bottles, products(id, name, bottles_per_pack, active)')))
    .filter((s) => s.products.active || s.bottles > 0).sort((a, b) => a.products.name.localeCompare(b.products.name, 'fr'));
  const cartes = h('div', { class: 'indicateurs' }, soldes.map((s) => indicateur({
    titre: s.products.name, valeurs: [formaterStock(s.bottles, s.products.bottles_per_pack)], aide: `Total : ${formaterStock(s.bottles, Infinity)}` })));
  if (session.compte.role === 'seller') return h('div', {}, h('div', { class: 'entete-page' }, h('h1', {}, 'Stock')), cartes);

  const mouvements = await listePaginee({
    titre: 'Mouvements de stock',
    vide: 'Aucun mouvement enregistré.',
    charger: (debut, nombre) => lire(client.from('stock_movements')
      .select('id, type, delta, balance_after, reason, created_at, products(name, bottles_per_pack), sales(reference), purchases(reference), bonus_deliveries(reference), profiles(full_name)')
      .order('id', { ascending: false }).range(debut, debut + nombre - 1)),
    colonnes: [
      { titre: 'Date', valeur: (m) => formaterDate(m.created_at) },
      soldes.length > 1 && { titre: 'Produit', valeur: (m) => m.products.name },
      { titre: 'Mouvement', valeur: (m) => TYPES[m.type] },
      { titre: 'Référence ou motif', valeur: (m) => m.sales?.reference ?? m.purchases?.reference ?? m.bonus_deliveries?.reference ?? m.reason },
      { titre: 'Par', valeur: (m) => m.profiles.full_name },
      { titre: 'Quantité', nombre: true, valeur: (m) => signe(m.delta, m.products.bottles_per_pack) },
      { titre: 'Stock après', nombre: true, valeur: (m) => formaterStock(m.balance_after, m.products.bottles_per_pack) },
    ].filter(Boolean),
  });
  return h('div', {}, h('div', { class: 'entete-page' }, h('h1', {}, 'Stock')), cartes, mouvements,
    formulaireAjustement(outils, soldes), controleCoherence(outils));
}
