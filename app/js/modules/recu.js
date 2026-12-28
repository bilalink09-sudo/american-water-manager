// Reçus : affichage dans l'application et impression (58 mm, 80 mm, A4).
// Un reçu est relu depuis le serveur : il ne montre que ce qui est enregistré.
// Seule exception, le reçu provisoire d'une vente en attente, marqué comme tel.
import { formaterDate, formaterJour, formaterMontant, repere } from '../core/formats.js';
import { additionner, soustraire } from '../core/montants.js';
import { bouton, champ, chargement, message, ouvrirFenetre } from '../ui/composants.js';
import { h } from '../ui/dom.js';

const FORMATS = [['58', 'Ticket 58 mm'], ['80', 'Ticket 80 mm'], ['a4', 'Feuille A4']];
const CLE = 'awm.format-recu'; // l'imprimante dépend de l'appareil, pas du compte
const accorder = (n, mot) => `${n} ${mot}${n > 1 ? 's' : ''}`;

function formatEnregistre() {
  try {
    const lu = localStorage.getItem(CLE);
    return FORMATS.some(([f]) => f === lu) ? lu : '80';
  } catch { return '80'; }
}

const lignes = (paires) => h('dl', {}, paires.filter(Boolean).map(([titre, valeur, forte]) => h('div', { class: forte && 'forte' }, h('dt', {}, titre), h('dd', {}, valeur))));

function gabarit(depot, { titre, reference, annulation, corps }) {
  return h('article', { class: 'recu', 'aria-label': `${titre} ${reference}` },
    h('header', {},
      h('strong', { class: 'depot' }, depot.name),
      [depot.address, depot.phone && `Tél. ${depot.phone}`].filter(Boolean).map((t) => h('p', {}, t))),
    h('h3', {}, titre), h('p', { class: 'reference' }, reference),
    annulation && h('p', { class: 'annulation' }, 'ANNULÉ', h('small', {}, `le ${formaterDate(annulation)}`)),
    corps,
    (depot.legal || depot.footer) && h('footer', {}, [depot.legal, depot.footer].filter(Boolean).map((t) => h('p', {}, t))));
}

async function recuVente({ client, lire }, depot, id) {
  const [v] = await lire(client.from('sales').select(`id, reference, kind, currency, total::text, paid_at_sale::text, sold_at, cancelled_at,
    customers(name, phone), profiles!sold_by(full_name), credits(due_date), payments(reference, kind),
    sale_items(id, unit, quantity, unit_price::text, line_total::text, products(name))`).eq('id', id));
  if (!v) return null;
  const montant = (m) => formaterMontant(m, v.currency);
  const reste = soustraire(v.total, v.paid_at_sale);
  const articles = v.sale_items.toSorted((a, b) => a.products.name.localeCompare(b.products.name, 'fr') || b.unit.localeCompare(a.unit));
  return gabarit(depot, {
    titre: v.kind === 'cash' ? 'Reçu de vente' : 'Vente à crédit', reference: v.reference, annulation: v.cancelled_at,
    corps: [
      lignes([
        ['Date', formaterDate(v.sold_at)],
        v.payments.find((p) => p.kind === 'sale') && ['Paiement', v.payments.find((p) => p.kind === 'sale').reference],
        ['Vendeur', v.profiles.full_name],
        v.customers && ['Client', v.customers.name],
      ]),
      h('ul', {}, articles.map((a) => h('li', {}, h('span', {}, a.products.name),
        h('div', {}, h('span', {}, `${accorder(a.quantity, a.unit === 'pack' ? 'paquet' : 'bouteille')} × ${montant(a.unit_price)}`), h('span', {}, montant(a.line_total)))))),
      lignes([
        ['Total', montant(v.total), true],
        ['Payé', montant(v.paid_at_sale)],
        v.kind === 'credit' && ['Reste à payer', montant(reste), true],
        v.kind === 'credit' && v.credits?.due_date && ['À payer avant le', formaterJour(v.credits.due_date)],
      ]),
    ],
  });
}

async function recuRemboursement({ client, lire }, depot, id) {
  const [p] = await lire(client.from('payments').select(`id, reference, currency, amount::text, debt_after::text, paid_at, cancelled_at,
    profiles!received_by(full_name), sales(reference), credits(customers(name, phone))`).eq('id', id));
  if (!p) return null;
  const montant = (m) => formaterMontant(m, p.currency);
  return gabarit(depot, {
    titre: 'Reçu de remboursement', reference: p.reference, annulation: p.cancelled_at,
    corps: [
      lignes([
        ['Date', formaterDate(p.paid_at)],
        ['Encaissé par', p.profiles.full_name],
        ['Client', p.credits.customers.name],
        p.sales && ['Vente', p.sales.reference], // invisible pour un vendeur si la vente n'est pas la sienne
      ]),
      lignes([
        ['Dette avant', montant(additionner([p.debt_after, p.amount]))],
        ['Montant reçu', montant(p.amount), true],
        ['Reste à payer', montant(p.debt_after), true],
      ]),
    ],
  });
}

/** Imprime une copie du reçu seule sur la page, à la taille du papier. */
function imprimer(recu, format) {
  document.querySelector('.impression')?.remove();
  const copie = recu.cloneNode(true);
  const zone = h('div', { class: `impression papier-${format}` }, copie);
  document.body.append(zone);
  const hauteur = Math.ceil(copie.getBoundingClientRect().height * 25.4 / 96) + 6; // en mm, avec une marge pour la découpe
  const feuille = new CSSStyleSheet();
  feuille.replaceSync(format === 'a4' ? '@page { size: A4; margin: 15mm; }' : `@page { size: ${format}mm ${Math.max(hauteur, Number(format) + 1)}mm; margin: 0; }`);
  const titre = document.title;
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, feuille];
  document.documentElement.classList.add('imprime-recu');
  document.title = recu.querySelector('.reference').textContent; // nom proposé pour un PDF
  addEventListener('afterprint', () => {
    document.adoptedStyleSheets = document.adoptedStyleSheets.filter((f) => f !== feuille);
    document.documentElement.classList.remove('imprime-recu');
    document.title = titre;
    zone.remove();
  }, { once: true });
  print();
}

export const chargerDepot = ({ client, lire }) => lire(client.from('depot').select('name, address, phone, legal, footer')).then(([depot]) => depot);

/** genre : « vente » ou « remboursement ». */
export const montrerRecu = (outils, genre, id) => presenter(async () => {
  const recu = await (genre === 'vente' ? recuVente : recuRemboursement)(outils, await chargerDepot(outils), id);
  if (!recu) throw new Error('Ce reçu ne vous est pas accessible.');
  return recu;
});

/** Vente gardée sur l'appareil, sans numéro officiel. */
export const montrerRecuProvisoire = (outils, vente) => presenter(async () => {
  const { args, affichage, nom, cle } = vente;
  const montant = (m) => formaterMontant(m, args.p_currency);
  const depot = await chargerDepot(outils).catch(() => ({ name: 'American Water' })); // le reçu passe avant les coordonnées
  return gabarit(depot, {
    titre: 'REÇU PROVISOIRE', reference: `Repère ${repere(cle)}`,
    corps: [
      h('p', { class: 'annulation' }, 'EN ATTENTE', h('small', {}, 'Vente non encore validée par le serveur')),
      lignes([['Date', formaterDate(args.p_sold_at)], ['Vendeur', nom], affichage.client && ['Client', affichage.client]]),
      h('ul', {}, affichage.lignes.map((l) => h('li', {}, h('span', {}, l.nom),
        h('div', {}, h('span', {}, `${accorder(l.quantite, l.mot)} × ${montant(l.unitaire)}`), h('span', {}, montant(l.montant)))))),
      lignes([['Total', montant(args.p_expected_total), true], ['Payé', montant(args.p_expected_total)]]),
    ],
  });
});

async function presenter(preparer) {
  const zone = h('div', { class: 'apercu' }, chargement());
  const fenetre = ouvrirFenetre('Reçu', zone);
  const fermer = bouton('Fermer', () => fenetre.element.close(), 'large');
  fenetre.element.append(fermer);
  try {
    const recu = await preparer();
    const choix = champ({ libelle: 'Papier', nom: 'papier', options: FORMATS, valeur: formatEnregistre() });
    const format = choix.querySelector('select');
    const ajuster = () => { zone.className = `apercu papier-${format.value}`; };
    format.addEventListener('change', () => {
      ajuster();
      try { localStorage.setItem(CLE, format.value); } catch { /* le choix ne sera pas retenu */ }
    });
    ajuster();
    zone.replaceChildren(recu);
    fermer.before(choix, bouton('Imprimer', () => imprimer(recu, format.value), 'principal'));
  } catch (erreur) {
    zone.replaceChildren(message('erreur', `${erreur.message} L’opération reste enregistrée : retrouvez son reçu dans l’historique.`));
  }
  await fenetre.fermee;
}
