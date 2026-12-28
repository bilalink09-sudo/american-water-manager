import { formaterDate, formaterMontant, formaterStock, lireMontant, lireQuantite } from '../core/formats.js';
import { additionner, comparer, multiplier, soustraire } from '../core/montants.js';
import { bouton, champ, compteur, confirmer, DEVISES, etiquette, formulaire, listePaginee, message, recapitulatif } from '../ui/composants.js';
import { h } from '../ui/dom.js';
import { choisirClient, texteDettes } from './choix-client.js';
import { chargerCaisses, creerMaCaisse, nomCaisse, nomDevise, tarifsActuels } from './commun-caisse.js';
import { montrerRecu } from './recu.js';

const TYPES = [['cash', 'Comptant'], ['credit', 'À crédit']];

function nouvelleVente(outils, { produits, maCaisse, tarifs: tarifsLus }) {
  const enregistrer = outils.operation('enregistrer_vente');
  let tarifs = tarifsLus;
  let client = null;
  const prix = (produit, unite, devise) => tarifs.get(`${produit.id} ${unite} ${devise}`);
  const devises = DEVISES.filter(([d]) => produits.some((p) => prix(p, 'pack', d) || prix(p, 'bottle', d)));
  if (devises.length === 0) return message('alerte', 'Aucun produit avec un prix : la vente n’est pas encore possible.');

  const rappel = h('div', {});
  const conseils = h('div', { 'aria-live': 'polite' });
  const total = h('output', { class: 'total' });
  const zoneClient = h('div', { class: 'champ' });
  const zoneCredit = h('div', { class: 'colonnes', hidden: true },
    champ({ libelle: 'Payé maintenant', nom: 'acompte', inputmode: 'decimal', facultatif: true, aide: 'Vide = rien n’est payé aujourd’hui.' }),
    champ({ libelle: 'À payer avant le', nom: 'echeance', type: 'date', facultatif: true }));

  const articles = produits.map((p) => ({ produit: p, tarif: h('p', { class: 'aide' }), paquets: compteur({ libelle: 'Paquets', nom: `paquets-${p.id}` }),
    bouteilles: compteur({ libelle: 'Bouteilles', nom: `bouteilles-${p.id}` }) }));

  /** Quantités et prix saisis. Lève une erreur si la saisie est inexploitable. */
  function lire(v) {
    const lignes = articles.flatMap(({ produit }) => [['pack', 'paquets', 'paquet'], ['bottle', 'bouteilles', 'bouteille']].map(([unite, nom, mot]) => {
      const quantite = lireQuantite(v[`${nom}-${produit.id}`]);
      const unitaire = prix(produit, unite, v.devise);
      if (quantite && !unitaire) throw new Error(`${produit.name} : aucun prix par ${mot} en ${nomDevise(v.devise)}.`);
      return { produit, unite, mot, quantite, unitaire, montant: quantite ? multiplier(unitaire, quantite) : null };
    })).filter((l) => l.quantite > 0);
    return { lignes, total: additionner(lignes.map((l) => l.montant)) };
  }

  function dessinerClient() {
    const credit = formulaireVente.elements.type.value === 'credit';
    const dettes = client && texteDettes(client.dettes);
    zoneClient.replaceChildren(...[h('strong', {}, 'Client'), !credit && h('small', {}, ' (facultatif)'),
      h('p', {}, client?.nom ?? 'Aucun client choisi', dettes && ' ', dettes && etiquette(client.en_retard ? 'erreur' : 'alerte', `Doit déjà ${dettes}`)),
      h('div', { class: 'actions' },
        bouton(client ? 'Changer de client' : 'Choisir un client', async () => { client = await choisirClient(outils) ?? client; dessinerClient(); }, 'petit'),
        client && bouton('Retirer', () => { client = null; dessinerClient(); }, 'petit'))].filter(Boolean));
  }

  function actualiser() {
    const v = Object.fromEntries(new FormData(formulaireVente));
    const avis = [];
    for (const { produit, tarif } of articles) {
      const p = prix(produit, 'pack', v.devise);
      const b = prix(produit, 'bottle', v.devise);
      tarif.textContent = `${p ? `Paquet ${formaterMontant(p, v.devise)}` : 'Paquet sans prix'} · ${b ? `Bouteille ${formaterMontant(b, v.devise)}` : 'Bouteille sans prix'} · En stock : ${formaterStock(produit.stock, produit.bottles_per_pack)}`;
    }
    try {
      const { lignes, total: somme } = lire(v);
      total.textContent = `Total : ${formaterMontant(somme, v.devise)}`;
      for (const { produit, bouteilles, paquets } of articles) {
        const taille = produit.bottles_per_pack;
        const quantite = (unite) => lignes.find((l) => l.produit === produit && l.unite === unite)?.quantite ?? 0;
        if (quantite('pack') * taille + quantite('bottle') > produit.stock) avis.push(message('alerte', `${produit.name} : le stock affiché est insuffisant (${formaterStock(produit.stock, taille)}).`));
        const [paquet, bouteille] = [prix(produit, 'pack', v.devise), prix(produit, 'bottle', v.devise)];
        if (paquet && quantite('bottle') >= taille && comparer(multiplier(bouteille, taille), paquet) > 0) {
          avis.push(message('info', h('p', {}, `${taille} bouteilles à l’unité coûtent ${formaterMontant(multiplier(bouteille, taille), v.devise)} ; un paquet coûte ${formaterMontant(paquet, v.devise)}.`),
            bouton('Compter en paquets', () => {
              paquets.querySelector('input').value = quantite('pack') + Math.floor(quantite('bottle') / taille);
              bouteilles.querySelector('input').value = quantite('bottle') % taille || '';
              actualiser();
            }, 'petit')));
        }
      }
    } catch (erreur) {
      total.textContent = 'Total : —';
      avis.push(message('alerte', erreur.message));
    }
    conseils.replaceChildren(...avis);
    rappel.replaceChildren(maCaisse.rappel(v.devise, actualiser));
    zoneCredit.hidden = v.type !== 'credit';
    dessinerClient();
  }

  async function verifier(v) {
    const { lignes, total: somme } = lire(v);
    if (lignes.length === 0) throw new Error('Indiquez le nombre de paquets ou de bouteilles.');
    const credit = v.type === 'credit';
    if (credit && !client) throw new Error('Une vente à crédit exige un client : choisissez-le ou créez sa fiche.');
    const acompte = credit && !/^[\s0]*$/.test(v.acompte) ? lireMontant(v.acompte, v.devise) : null;
    if (acompte && comparer(acompte, somme) > 0) throw new Error('Le montant payé dépasse le total de la vente.');
    const paye = credit ? acompte ?? '0' : somme;
    const raison = maCaisse.blocage(v.devise);
    if (raison) throw new Error(raison);
    if ((!credit || acompte) && !await maCaisse.exiger(v.devise)) return;
    actualiser();

    let resultat;
    const fait = await confirmer({
      titre: 'Confirmer la vente',
      contenu: recapitulatif([
        ...lignes.map((l) => [`${l.quantite} ${l.mot}${l.quantite > 1 ? 's' : ''}${produits.length > 1 ? ` ${l.produit.name}` : ''} × ${formaterMontant(l.unitaire, v.devise)}`, formaterMontant(l.montant, v.devise)]),
        ['Total', formaterMontant(somme, v.devise)],
        client && ['Client', client.nom],
        [credit ? 'Payé maintenant' : 'À encaisser', formaterMontant(paye, v.devise)],
        credit && ['Reste à payer', formaterMontant(soustraire(somme, paye), v.devise)],
      ]),
      bouton: credit ? 'Enregistrer la vente à crédit' : 'Encaisser et enregistrer',
      envoyer: async () => {
        try {
          resultat = await enregistrer({
            p_kind: v.type, p_currency: v.devise, p_expected_total: somme,
            p_items: produits.map((p) => ({ product_id: p.id, packs: lireQuantite(v[`paquets-${p.id}`]), bottles: lireQuantite(v[`bouteilles-${p.id}`]) })).filter((i) => i.packs + i.bottles > 0),
            p_customer_id: client?.id ?? null, p_paid: credit ? acompte : null, p_due_date: (credit && v.echeance) || null,
          });
        } catch (erreur) {
          if (erreur.code === 'total_different') { // un prix vient de changer : l'écran se met à jour derrière la fenêtre
            tarifs = await tarifsActuels(outils, produits);
            actualiser();
          }
          throw erreur;
        }
      },
    });
    if (!fait) return;
    await outils.recharger(`Vente ${resultat.reference} enregistrée.`);
    await montrerRecu(outils, 'vente', resultat.id);
  }

  const formulaireVente = formulaire({
    champs: [rappel,
      ...articles.map(({ produit, tarif, paquets, bouteilles }) => h('fieldset', {}, h('legend', {}, produit.name), tarif, h('div', { class: 'colonnes' }, paquets, bouteilles))),
      h('div', { class: 'colonnes' }, champ({ libelle: 'Devise', nom: 'devise', options: devises }), champ({ libelle: 'Type de vente', nom: 'type', options: TYPES })),
      zoneClient, zoneCredit, conseils, total],
    bouton: 'Vérifier la vente',
    envoyer: verifier,
  });
  formulaireVente.addEventListener('input', (e) => { if (e.target.name) actualiser(); });
  actualiser();
  return h('section', { class: 'carte' }, h('h2', {}, 'Nouvelle vente'), formulaireVente);
}

async function annuler(outils, vente) {
  const operation = outils.operation('annuler_vente');
  const [caisses, paiements] = await Promise.all([chargerCaisses(outils), // l'acompte et les remboursements éventuels
    outils.lire(outils.client.from('payments').select('amount::text').eq('sale_id', vente.id).is('cancelled_at', null))]);
  const rendu = paiements.length > 0 && formaterMontant(additionner(paiements.map((p) => p.amount)), vente.currency);
  const fait = await confirmer({
    titre: `Annuler la vente ${vente.reference} ?`,
    contenu: h('p', {}, 'Les bouteilles reviendront dans le stock.', vente.kind === 'credit' && ' La dette du client sera annulée.',
      rendu && h('span', {}, ' À rendre au client : ', h('strong', {}, rendu), '.')),
    champs: [
      champ({ libelle: 'Motif', nom: 'motif', minlength: 3 }),
      rendu && champ({ libelle: 'Caisse qui rend l’argent', nom: 'caisse', options: caisses.filter((c) => c.currency === vente.currency).map((c) => [c.id, nomCaisse(c)]) }),
    ],
    bouton: 'Annuler la vente',
    envoyer: (v) => operation({ p_sale_id: vente.id, p_reason: v.motif, p_account_id: v.caisse ?? null }),
  });
  if (fait) await outils.recharger(`Vente ${vente.reference} annulée.`);
}

const decrire = (i) => `${i.quantity} ${i.unit === 'pack' ? 'paquet' : 'bouteille'}${i.quantity > 1 ? 's' : ''}`;

/** Historique des ventes, filtré par client sur sa fiche. La RLS limite un vendeur aux siennes. */
export function historiqueVentes(outils, { titre, vide, clientId }) {
  const { client, lire, session } = outils;
  const responsable = session.compte.role !== 'seller';
  return listePaginee({
    titre, vide,
    charger: (debut, nombre) => {
      const requete = client.from('sales').select(`id, reference, kind, currency, total::text, created_at, sold_at, cancelled_at, cancel_reason,
        customers(name), profiles!sold_by(full_name), credits(remaining::text), sale_items(id, unit, quantity, products(name))`);
      return lire((clientId ? requete.eq('customer_id', clientId) : requete)
        .order('created_at', { ascending: false }).order('id').range(debut, debut + nombre - 1));
    },
    colonnes: [
      { titre: 'Référence', valeur: (v) => v.reference },
      { titre: 'Date', valeur: (v) => formaterDate(v.sold_at) },
      responsable && { titre: 'Vendeur', valeur: (v) => v.profiles.full_name },
      !clientId && { titre: 'Client', valeur: (v) => v.customers?.name ?? '—' },
      { titre: 'Articles', valeur: (v) => {
        const plusieurs = new Set(v.sale_items.map((i) => i.products.name)).size > 1;
        return v.sale_items.toSorted((a, b) => b.unit.localeCompare(a.unit)).map((i) => decrire(i) + (plusieurs ? ` ${i.products.name}` : '')).join(', ');
      } },
      { titre: 'Total', nombre: true, valeur: (v) => formaterMontant(v.total, v.currency) },
      { titre: 'État', valeur: (v) => {
        if (v.cancelled_at) return h('span', {}, etiquette('erreur', 'Annulée'), ' ', h('small', {}, v.cancel_reason));
        if (v.credits && comparer(v.credits.remaining, '0') > 0) return etiquette('alerte', `Reste ${formaterMontant(v.credits.remaining, v.currency)}`);
        return etiquette('succes', 'Payée');
      } },
      { titre: 'Actions', valeur: (v) => h('div', { class: 'actions' }, bouton('Reçu', () => montrerRecu(outils, 'vente', v.id), 'petit'),
        responsable && !v.cancelled_at && bouton('Annuler', () => annuler(outils, v), 'petit')) },
    ].filter(Boolean),
  });
}

export async function afficher(outils) {
  const { client, lire, session } = outils;
  const [lus, maCaisse, historique] = await Promise.all([
    lire(client.from('products').select('id, name, bottles_per_pack, stock_balances(bottles)').eq('active', true).order('name')),
    creerMaCaisse(outils),
    historiqueVentes(outils, { titre: session.compte.role === 'seller' ? 'Mes ventes' : 'Historique des ventes', vide: 'Aucune vente enregistrée.' }),
  ]);
  const produits = lus.map((p) => ({ ...p, stock: p.stock_balances.bottles }));
  const tarifs = await tarifsActuels(outils, produits);
  return h('div', {}, h('div', { class: 'entete-page' }, h('h1', {}, 'Ventes')), nouvelleVente(outils, { produits, maCaisse, tarifs }), historique);
}
