import { formaterDate, formaterMontant, formaterStock, lireMontant, lireQuantite } from '../core/formats.js';
import { additionner, comparer, multiplier, soustraire } from '../core/montants.js';
import { bouton, champ, compteur, confirmer, DEVISES, etiquette, formulaire, listePaginee, message, recapitulatif } from '../ui/composants.js';
import { h } from '../ui/dom.js';
import { choisirClient, texteDettes } from './choix-client.js';
import { chargerCaisses, creerMaCaisse, nomCaisse, nomDevise, tarifsActuels } from './commun-caisse.js';
import { chargerDepot, montrerRecu, montrerRecuProvisoire } from './recu.js';
import { ventesDeCetAppareil, ventesRefusees } from './ventes-en-attente.js';
import { heureCorrigee } from '../offline/horloge.js';

const TYPES = [['cash', 'Comptant'], ['credit', 'À crédit']];

function nouvelleVente(outils, { produits, maCaisse, tarifs: tarifsLus }) {
  const { file, reseau } = outils;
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
    const coupe = reseau.horsLigne && !await reseau.verifier();
    if (credit && coupe) throw new Error('Une vente à crédit exige une connexion Internet.');
    if (credit && !client) throw new Error('Une vente à crédit exige un client : choisissez-le ou créez sa fiche.');
    const acompte = credit && !/^[\s0]*$/.test(v.acompte) ? lireMontant(v.acompte, v.devise) : null;
    if (acompte && comparer(acompte, somme) > 0) throw new Error('Le montant payé dépasse le total de la vente.');
    const paye = credit ? acompte ?? '0' : somme;
    const raison = maCaisse.blocage(v.devise);
    if (raison) throw new Error(raison);
    if (coupe) {
      const manque = produits.find((p) => lignes.filter((l) => l.produit === p).reduce((n, l) => n + l.quantite * (l.unite === 'pack' ? p.bottles_per_pack : 1), 0) > p.stock);
      if (manque) throw new Error(`${manque.name} : hors connexion, impossible de vendre plus que le dernier stock connu (${formaterStock(manque.stock, manque.bottles_per_pack)}).`);
    }
    if ((!credit || acompte) && !await maCaisse.exiger(v.devise)) return;
    actualiser();

    const articlesVendus = produits.map((p) => ({ product_id: p.id, packs: lireQuantite(v[`paquets-${p.id}`]), bottles: lireQuantite(v[`bouteilles-${p.id}`]) })).filter((i) => i.packs + i.bottles > 0);
    /** Garde la vente sur l'appareil. La clé d'un envoi interrompu est reprise : le serveur ne la comptera qu'une fois. */
    const mettreEnAttente = async (cle, heure) => {
      try {
        return await file.ajouter({ cle: cle ?? crypto.randomUUID(), nom: outils.session.compte.nom,
          args: { p_currency: v.devise, p_items: articlesVendus, p_expected_total: somme, p_customer_id: client?.id ?? null, p_sold_at: heure },
          affichage: { client: client?.nom ?? null, lignes: lignes.map((l) => ({ nom: l.produit.name, mot: l.mot, quantite: l.quantite, unitaire: l.unitaire, montant: l.montant })) } });
      } catch (erreur) {
        throw new Error('Connexion coupée, et cet appareil n’a pas pu garder la vente. Réessayez ; sinon, notez-la sur papier et vérifiez l’historique dès le retour du réseau.', { cause: erreur });
      }
    };

    let resultat;
    let enAttente = null;
    const fait = await confirmer({
      titre: 'Confirmer la vente',
      contenu: recapitulatif([
        ...lignes.map((l) => [`${l.quantite} ${l.mot}${l.quantite > 1 ? 's' : ''}${produits.length > 1 ? ` ${l.produit.name}` : ''} × ${formaterMontant(l.unitaire, v.devise)}`, formaterMontant(l.montant, v.devise)]),
        ['Total', formaterMontant(somme, v.devise)],
        client && ['Client', client.nom],
        [credit ? 'Payé maintenant' : 'À encaisser', formaterMontant(paye, v.devise)],
        credit && ['Reste à payer', formaterMontant(soustraire(somme, paye), v.devise)],
        reseau.horsLigne && ['Connexion', 'Hors connexion : reçu provisoire'],
      ]),
      bouton: credit ? 'Enregistrer la vente à crédit' : 'Encaisser et enregistrer',
      envoyer: async () => {
        const heure = heureCorrigee().toISOString();
        try {
          resultat = await enregistrer({
            p_kind: v.type, p_currency: v.devise, p_expected_total: somme,
            p_items: articlesVendus,
            p_customer_id: client?.id ?? null, p_paid: credit ? acompte : null, p_due_date: (credit && v.echeance) || null,
          });
        } catch (erreur) {
          if (!credit && ['reseau', 'hors_ligne'].includes(erreur.code)) {
            enAttente = await mettreEnAttente(erreur.cle, heure);
            return;
          }
          if (erreur.code === 'total_different') { // un prix vient de changer : l'écran se met à jour derrière la fenêtre
            tarifs = await tarifsActuels(outils, produits);
            actualiser();
          }
          throw erreur;
        }
      },
    });
    if (!fait) return;
    if (enAttente) {
      // Simple réponse perdue ? Le numéro officiel arrive alors tout de suite.
      if (await reseau.verifier()) await file.synchroniser();
      const etat = (await file.miennes()).find((x) => x.cle === enAttente.cle) ?? enAttente;
      if (etat.etat !== 'enregistree') {
        await outils.recharger();
        if (etat.etat === 'attente') await montrerRecuProvisoire(outils, etat);
        return;
      }
      resultat = etat;
    }
    await outils.recharger(`Vente ${resultat.reference} enregistrée.`);
    await montrerRecu(outils, 'vente', resultat.id);
  }

  const formulaireVente = formulaire({
    champs: [h('div', { class: 'vente-saisie' }, rappel,
      articles.map(({ produit, tarif, paquets, bouteilles }) => h('fieldset', {}, h('legend', {}, produit.name), tarif, h('div', { class: 'colonnes' }, paquets, bouteilles))),
      h('div', { class: 'colonnes' }, champ({ libelle: 'Devise', nom: 'devise', options: devises }), champ({ libelle: 'Type de vente', nom: 'type', options: TYPES }))),
    h('div', { class: 'vente-resume' }, zoneClient, zoneCredit, conseils, total)],
    bouton: 'Vérifier la vente',
    envoyer: verifier,
  });
  formulaireVente.classList.add('vente');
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
      const requete = client.from('sales').select(`id, reference, kind, currency, total::text, created_at, sold_at, offline, cancelled_at, cancel_reason,
        customers(name), profiles!sold_by(full_name), credits(remaining::text), sale_items(id, unit, quantity, products(name))`);
      return lire((clientId ? requete.eq('customer_id', clientId) : requete)
        .order('created_at', { ascending: false }).order('id').range(debut, debut + nombre - 1));
    },
    colonnes: [
      { titre: 'Référence', valeur: (v) => v.reference },
      { titre: 'Date', valeur: (v) => h('span', {}, formaterDate(v.sold_at), v.offline && h('small', {}, ' hors connexion')) },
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

/** Tout ce qu'il faut pour vendre, avec ou sans connexion. Le stock est diminué des ventes en attente. */
async function chargerVente(outils) {
  const { client, lire, file } = outils;
  const [lus, maCaisse, enAttente] = await Promise.all([
    lire(client.from('products').select('id, name, bottles_per_pack, stock_balances(bottles)').eq('active', true).order('name')),
    creerMaCaisse(outils),
    file.miennes().catch(() => []),
  ]);
  const reserve = (p) => enAttente.filter((v) => v.etat === 'attente').flatMap((v) => v.args.p_items).filter((i) => i.product_id === p.id)
    .reduce((n, i) => n + i.packs * p.bottles_per_pack + i.bottles, 0);
  const produits = lus.map((p) => ({ ...p, stock: Math.max(0, p.stock_balances.bottles - reserve(p)) }));
  return { produits, maCaisse, tarifs: await tarifsActuels(outils, produits) };
}

/** Garde d'avance sur l'appareil les données nécessaires à une vente hors connexion. */
export const preparerHorsConnexion = (outils) => Promise.all([chargerVente(outils), chargerDepot(outils)]);

export async function afficher(outils) {
  const vendeur = outils.session.compte.role === 'seller';
  const [vente, historique, appareil] = await Promise.all([
    chargerVente(outils),
    historiqueVentes(outils, { titre: vendeur ? 'Mes ventes' : 'Historique des ventes', vide: 'Aucune vente enregistrée.' })
      .catch((erreur) => { if (erreur.code !== 'hors_ligne') throw erreur; return message('alerte', `Historique : ${erreur.message}`); }),
    ventesDeCetAppareil(outils),
  ]);
  return h('div', {}, h('div', { class: 'entete-page' }, h('h1', {}, 'Ventes')),
    !vendeur && await ventesRefusees(outils, vente.produits), appareil, nouvelleVente(outils, vente), historique);
}
