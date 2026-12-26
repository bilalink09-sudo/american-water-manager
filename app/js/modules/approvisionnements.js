import { formaterDate, formaterMontant, formaterStock, lireDateHeure, lireMontant, lireQuantite } from '../core/formats.js';
import { bouton, champ, confirmer, DEVISES, etiquette, formulaire, listePaginee, quantite, recapitulatif } from '../ui/composants.js';
import { h } from '../ui/dom.js';

const nomCaisse = (c) => `${c.profiles?.full_name ? `Caisse de ${c.profiles.full_name}` : 'Caisse principale'} (${formaterMontant(c.balance, c.currency)})`;

/** Caisses utilisables : les principales et celles dont la session est ouverte. */
async function chargerCaisses({ client, lire }) {
  const caisses = await lire(client.from('cash_accounts').select('id, user_id, currency, balance::text, profiles(full_name), cash_sessions(status)'));
  return caisses.filter((c) => !c.user_id || c.cash_sessions.some((s) => s.status === 'open'))
    .sort((a, b) => Number(Boolean(a.user_id)) - Number(Boolean(b.user_id)));
}

function nouvelApprovisionnement(outils, { produits, fournisseurs, caisses }) {
  const enregistrer = outils.operation('enregistrer_approvisionnement');
  return h('section', { class: 'carte' },
    h('h2', {}, 'Enregistrer une réception'),
    formulaire({
      champs: [h('div', { class: 'colonnes' },
        champ({ libelle: 'Produit', nom: 'produit', options: produits.map((p) => [p.id, p.name]) }),
        quantite({ libelle: 'Nombre de paquets reçus', nom: 'paquets' }),
        champ({ libelle: 'Fournisseur', nom: 'fournisseur', facultatif: true, options: [['', '—'], ...fournisseurs.map((f) => [f.id, f.name])] }),
        champ({ libelle: 'Date de réception', nom: 'date', type: 'datetime-local', facultatif: true, aide: 'Vide = maintenant.' }),
        champ({ libelle: 'Coût d’achat total', nom: 'cout', inputmode: 'decimal', facultatif: true }),
        champ({ libelle: 'Devise du coût', nom: 'devise', options: DEVISES }),
        champ({ libelle: 'Payé depuis', nom: 'caisse', facultatif: true, options: [['', 'Aucune caisse'], ...caisses.map((c) => [c.id, nomCaisse(c)])] })),
      champ({ libelle: 'Observation', nom: 'note', facultatif: true })],
      bouton: 'Vérifier la réception',
      envoyer: async (v) => {
        const produit = produits.find((p) => p.id === v.produit);
        const paquets = lireQuantite(v.paquets);
        if (paquets === 0) throw new Error('Indiquez le nombre de paquets reçus.');
        const cout = v.cout.trim() ? lireMontant(v.cout, v.devise) : null;
        const caisse = caisses.find((c) => c.id === v.caisse);
        if (caisse && !cout) throw new Error('Indiquez le coût pour payer depuis une caisse.');
        if (caisse && caisse.currency !== v.devise) throw new Error('La devise du coût doit être celle de la caisse.');
        const fait = await confirmer({
          titre: 'Confirmer la réception',
          contenu: recapitulatif([
            ['Produit', produit.name],
            ['Quantité', `${formaterStock(paquets * produit.bottles_per_pack, produit.bottles_per_pack)} = ${formaterStock(paquets * produit.bottles_per_pack, Infinity)}`],
            ['Fournisseur', fournisseurs.find((f) => f.id === v.fournisseur)?.name ?? 'Non renseigné'],
            ['Coût', cout ? formaterMontant(cout, v.devise) : 'Non renseigné'],
            cout && ['Payé depuis', caisse ? nomCaisse(caisse) : 'Aucune caisse'],
          ]),
          bouton: 'Enregistrer la réception',
          envoyer: () => enregistrer({
            p_items: [{ product_id: produit.id, packs: paquets }], p_supplier_id: v.fournisseur || null, p_received_at: lireDateHeure(v.date),
            p_currency: cout ? v.devise : null, p_total_cost: cout, p_pay_from_account: caisse?.id ?? null, p_notes: v.note || null,
          }),
        });
        if (fait) await outils.recharger('Réception enregistrée, stock mis à jour.');
      },
    }));
}

async function annuler(outils, achat, caisses) {
  const operation = outils.operation('annuler_approvisionnement');
  const possibles = caisses.filter((c) => c.currency === achat.currency);
  const fait = await confirmer({
    titre: `Annuler ${achat.reference} ?`,
    contenu: h('p', {}, 'Les bouteilles reçues seront retirées du stock.', achat.paid && ' L’argent payé reviendra dans la caisse choisie.'),
    champs: [
      champ({ libelle: 'Motif', nom: 'motif', minlength: 3 }),
      achat.paid && champ({ libelle: 'Caisse qui reçoit l’argent', nom: 'caisse', options: possibles.map((c) => [c.id, nomCaisse(c)]) }),
    ],
    bouton: 'Annuler l’approvisionnement',
    envoyer: (v) => operation({ p_purchase_id: achat.id, p_reason: v.motif, p_account_id: v.caisse ?? null }),
  });
  if (fait) await outils.recharger(`${achat.reference} annulé.`);
}

export async function afficher(outils) {
  const { client, lire } = outils;
  const [produits, fournisseurs, caisses] = await Promise.all([
    lire(client.from('products').select('id, name, bottles_per_pack').eq('active', true).order('name')),
    lire(client.from('suppliers').select('id, name').eq('active', true).order('name')),
    chargerCaisses(outils),
  ]);
  const historique = await listePaginee({
    titre: 'Historique',
    vide: 'Aucun approvisionnement enregistré.',
    charger: (debut, nombre) => lire(client.from('purchases')
      .select('id, reference, received_at, created_at, currency, total_cost::text, paid, notes, cancelled_at, cancel_reason, suppliers(name), profiles!created_by(full_name), purchase_items(bottles, products(name, bottles_per_pack))')
      .order('created_at', { ascending: false }).order('id').range(debut, debut + nombre - 1)),
    colonnes: [
      { titre: 'Référence', valeur: (a) => a.reference },
      { titre: 'Reçu le', valeur: (a) => formaterDate(a.received_at) },
      { titre: 'Quantité', valeur: (a) => a.purchase_items.map((i) => `${a.purchase_items.length > 1 ? `${i.products.name} : ` : ''}${formaterStock(i.bottles, i.products.bottles_per_pack)}`).join(', ') },
      { titre: 'Fournisseur', valeur: (a) => a.suppliers?.name ?? '—' },
      { titre: 'Par', valeur: (a) => a.profiles.full_name },
      { titre: 'Coût', nombre: true, valeur: (a) => (a.total_cost ? formaterMontant(a.total_cost, a.currency) : '—') },
      { titre: 'État', valeur: (a) => (a.cancelled_at ? h('span', {}, etiquette('erreur', 'Annulé'), ' ', h('small', {}, a.cancel_reason))
        : bouton('Annuler', () => annuler(outils, a, caisses), 'petit')) },
    ],
  });
  return h('div', {}, h('div', { class: 'entete-page' }, h('h1', {}, 'Approvisionnements')),
    nouvelApprovisionnement(outils, { produits, fournisseurs, caisses }), historique);
}
