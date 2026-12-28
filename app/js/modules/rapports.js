import { formaterDate, formaterJour, formaterMontant, formaterStock, jourKinshasa } from '../core/formats.js';
import { additionner } from '../core/montants.js';
import { periode, PERIODES } from '../core/periodes.js';
import { champ, DEVISES, indicateur, message, tableau } from '../ui/composants.js';
import { h } from '../ui/dom.js';
import { nomDevise } from './commun-caisse.js';

const MOIS = new Intl.DateTimeFormat('fr-FR', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const nombre = (titre, valeur) => ({ titre, nombre: true, valeur });
const montant = (titre, cle) => nombre(titre, (l) => formaterMontant(l[cle], l.devise));
const nul = (texte) => !/[1-9]/.test(texte);
const ecart = (n, parPaquet) => (n === 0 ? '—' : `${n > 0 ? '+' : '−'}${formaterStock(Math.abs(n), parPaquet)}`);

/** Une valeur par devise ; le FC est toujours affiché, l'USD seulement s'il existe. */
const parDevise = (lignes, cle) => DEVISES.map(([d]) => [d, lignes.find((l) => l.devise === d)?.[cle]])
  .filter(([d, m]) => m || d === 'CDF').map(([d, m]) => formaterMontant(m ?? '0', d));

function totauxDepenses(lignes) {
  return DEVISES.map(([d]) => ({ devise: d, montant: additionner(lignes.filter((l) => l.devise === d).map((l) => l.montant)) })).filter((t) => !nul(t.montant));
}

function presenter(r) {
  const vide = 'Aucune opération sur cette période.';
  const devise = { titre: 'Devise', valeur: (l) => nomDevise(l.devise) };
  return h('div', {},
    h('div', { class: 'indicateurs' },
      indicateur({ titre: 'Chiffre d’affaires', valeurs: parDevise(r.ventes, 'montant'), aide: 'Valeur des ventes, payées ou non.' }),
      indicateur({ titre: 'Encaissements', valeurs: parDevise(r.encaissements, 'montant'), aide: 'Argent réellement reçu des clients, remboursements compris.' }),
      indicateur({ titre: 'Créances à ce jour', valeurs: parDevise(r.creances, 'reste'), aide: 'Ce que les clients doivent aujourd’hui, toutes périodes confondues.' }),
      indicateur({ titre: 'Dépenses', valeurs: parDevise(totauxDepenses(r.depenses), 'montant'), aide: 'Hors achats de marchandises.' })),
    message('info', 'Aucun bénéfice n’est calculé : il faudrait connaître le coût d’achat de toutes les bouteilles vendues et toutes les charges.'),
    tableau({ titre: 'Ventes', vide, lignes: r.ventes, colonnes: [devise, nombre('Ventes', (l) => String(l.nombre)), montant('Chiffre d’affaires', 'montant'),
      montant('Payé à la vente', 'paye'), montant('Vendu à crédit', 'a_credit'), montant('Vente moyenne', 'moyenne')],
    pied: r.annulees.map((l) => h('p', { class: 'aide' }, `Non comptées : ${l.nombre} vente${l.nombre > 1 ? 's' : ''} annulée${l.nombre > 1 ? 's' : ''}, ${formaterMontant(l.montant, l.devise)}.`)) }),
    tableau({ titre: r.pas === 'mois' ? 'Évolution par mois' : 'Évolution par jour', vide, lignes: r.evolution, colonnes: [
      { titre: r.pas === 'mois' ? 'Mois' : 'Jour', valeur: (l) => (r.pas === 'mois' ? MOIS.format(new Date(`${l.debut}T00:00:00Z`)) : formaterJour(l.debut)) },
      nombre('Ventes', (l) => String(l.ventes)), montant('Chiffre d’affaires', 'montant'), montant('Encaissements', 'encaisse')] }),
    tableau({ titre: 'Ventes par produit', vide, lignes: r.par_produit, colonnes: [{ titre: 'Produit', valeur: (l) => l.produit }, nombre('Paquets', (l) => String(l.paquets)),
      nombre('Bouteilles à l’unité', (l) => String(l.unites)), nombre('Total en bouteilles', (l) => String(l.bouteilles)), montant('Montant', 'montant')] }),
    tableau({ titre: 'Ventes par utilisateur', vide, lignes: r.par_vendeur, colonnes: [{ titre: 'Nom', valeur: (l) => l.vendeur }, nombre('Ventes', (l) => String(l.nombre)),
      montant('Chiffre d’affaires', 'montant'), montant('Dont à crédit', 'a_credit')] }),
    tableau({ titre: 'Encaissements', vide, lignes: r.encaissements, colonnes: [devise, nombre('Paiements', (l) => String(l.nombre)), montant('Reçu à la vente', 'a_la_vente'),
      montant('Remboursements de crédits', 'remboursements'), montant('Total', 'montant')] }),
    tableau({ titre: 'Remboursements par client', vide, lignes: r.remboursements, colonnes: [{ titre: 'Client', valeur: (l) => h('a', { href: `#/clients/${l.id}` }, l.client) },
      nombre('Remboursements', (l) => String(l.nombre)), montant('Montant', 'montant')] }),
    tableau({ titre: 'Crédits à ce jour', vide: 'Aucune dette en cours.', lignes: r.creances, colonnes: [devise, nombre('Crédits en cours', (l) => String(l.nombre)),
      nombre('Clients', (l) => String(l.clients)), montant('Reste à payer', 'reste'), montant('Dont en retard', 'en_retard')],
    pied: h('p', { class: 'aide' }, 'Le détail par client se trouve dans Clients et crédits.') }),
    tableau({ titre: 'Dépenses', vide, lignes: r.depenses, colonnes: [{ titre: 'Catégorie', valeur: (l) => l.categorie }, nombre('Nombre', (l) => String(l.nombre)), montant('Montant', 'montant')] }),
    tableau({ titre: 'Approvisionnements', vide, lignes: r.approvisionnements, colonnes: [{ titre: 'Produit', valeur: (l) => l.produit }, nombre('Réceptions', (l) => String(l.nombre)),
      nombre('Paquets reçus', (l) => String(l.paquets)), nombre('Bouteilles reçues', (l) => String(l.bouteilles))],
    pied: [...r.couts.map((c) => h('p', {}, `Coût déclaré : ${formaterMontant(c.montant, c.devise)} (${c.nombre} réception${c.nombre > 1 ? 's' : ''}).`)),
      r.sans_cout > 0 && h('p', { class: 'aide' }, `${r.sans_cout} réception${r.sans_cout > 1 ? 's' : ''} sans coût renseigné.`)] }),
    tableau({ titre: 'Stock', vide: 'Aucun produit.', lignes: r.stock, colonnes: [{ titre: 'Produit', valeur: (l) => l.produit }, nombre('Au début', (l) => formaterStock(l.debut, l.par_paquet)),
      nombre('Reçu', (l) => ecart(l.recu, l.par_paquet)), nombre('Vendu', (l) => ecart(l.vendu, l.par_paquet)), nombre('Casse et pertes', (l) => ecart(l.perdu, l.par_paquet)),
      nombre('Inventaires', (l) => ecart(l.inventaire, l.par_paquet)), nombre('À la fin', (l) => formaterStock(l.fin, l.par_paquet))],
    pied: h('p', { class: 'aide' }, 'Selon la date d’enregistrement ; les annulations sont déduites.') }),
    tableau({ titre: 'Clôtures de caisse', vide, lignes: r.clotures, colonnes: [devise, nombre('Clôtures', (l) => String(l.nombre)), montant('Théorique', 'theorique'), montant('Compté', 'compte'),
      montant('Manquants', 'manquants'), montant('Excédents', 'excedents'), montant('Versé', 'verse')] }));
}

export async function afficher(outils) {
  const jour = jourKinshasa();
  const zone = h('div', {});
  let numero = 0;
  const choix = champ({ libelle: 'Période', nom: 'periode', options: PERIODES });
  const du = champ({ libelle: 'Du', nom: 'du', type: 'date', valeur: jour, max: jour });
  const au = champ({ libelle: 'Au', nom: 'au', type: 'date', valeur: jour, max: jour });
  const [select, debut, fin] = [choix.querySelector('select'), du.querySelector('input'), au.querySelector('input')];
  const charger = async () => {
    const mien = numero += 1;
    let resultat;
    try {
      if (!debut.value || !fin.value) throw new Error('Indiquez les deux dates de la période.');
      if (debut.value > fin.value) throw new Error('La date de début est après la date de fin.');
      resultat = h('div', {}, h('p', { class: 'aide' }, `Du ${formaterJour(debut.value)} au ${formaterJour(fin.value)} inclus. Calculé le ${formaterDate(new Date().toISOString())}.`),
        presenter(await outils.appeler('rapport_activite', { p_du: debut.value, p_au: fin.value })));
    } catch (erreur) { resultat = message('erreur', erreur.message); }
    if (mien === numero) zone.replaceChildren(resultat);
  };
  select.addEventListener('change', () => {
    if (select.value === 'libre') { debut.focus(); return; }
    [debut.value, fin.value] = periode(select.value, jour);
    charger();
  });
  for (const saisie of [debut, fin]) saisie.addEventListener('change', () => { select.value = 'libre'; charger(); });
  await charger();
  return h('div', {}, h('div', { class: 'entete-page' }, h('h1', {}, 'Rapports')), h('div', { class: 'colonnes' }, choix, du, au), zone);
}
