import { formaterDate, formaterJour, formaterMontant, formaterStock } from '../core/formats.js';
import { etiquette, indicateur, message, tableau } from '../ui/composants.js';
import { h } from '../ui/dom.js';

const TYPES = { vente: 'Vente', remboursement: 'Remboursement', approvisionnement: 'Approvisionnement', depense: 'Dépense' };
const ETATS = { open: ['succes', 'Ouverte'], counted: ['alerte', 'À valider'] };

/** Une ligne par devise, sans jamais les additionner. Le FC est toujours affiché. */
function parDevise(valeurs) {
  const lignes = [formaterMontant(valeurs.CDF?.montant ?? '0', 'CDF')];
  if (valeurs.USD) lignes.push(formaterMontant(valeurs.USD.montant, 'USD'));
  return lignes;
}

const compter = (valeurs) => (valeurs.CDF?.nombre ?? 0) + (valeurs.USD?.nombre ?? 0);
const pluriel = (n, mot) => `${n} ${mot}${n > 1 ? 's' : ''}`;

function alertes(caisses, estResponsable) {
  return caisses.flatMap((c) => {
    const qui = estResponsable ? `Caisse ${c.devise === 'CDF' ? 'FC' : c.devise} de ${c.titulaire}` : `Votre caisse ${c.devise === 'CDF' ? 'FC' : c.devise}`;
    if (c.en_retard) return [message('alerte', `${qui} : la journée du ${formaterJour(c.journee)} n’est pas clôturée. Les ventes sont bloquées.`)];
    if (c.etat === 'counted') return [message('info', `${qui} : comptage en attente de validation.`)];
    return [];
  });
}

export async function afficher({ appeler, session, client, lire }) {
  const [d, produits, refus] = await Promise.all([appeler('tableau_de_bord'), lire(client.from('products').select('name, bottles_per_pack')),
    session.compte.role === 'seller' ? [] : lire(client.from('refused_sales').select('id').is('resolved_at', null))]);
  const taille = new Map(produits.map((p) => [p.name, p.bottles_per_pack]));
  const estResponsable = session.compte.role !== 'seller';
  const portee = estResponsable ? '' : 'Mes ';

  return h('div', {},
    h('div', { class: 'entete-page' }, h('h1', {}, 'Tableau de bord'), h('p', { class: 'aide' }, `Journée du ${formaterJour(d.jour)}`)),
    refus.length > 0 && message('alerte', `${pluriel(refus.length, 'vente')} hors connexion ${refus.length > 1 ? 'refusées attendent' : 'refusée attend'} votre décision. `, h('a', { href: '#/ventes' }, 'Voir les ventes')),
    alertes(d.caisses, estResponsable),
    h('div', { class: 'indicateurs' },
      d.stock.map((s) => indicateur({ titre: d.stock.length > 1 ? `Stock : ${s.produit}` : 'Stock disponible',
        valeurs: [formaterStock(s.bouteilles, taille.get(s.produit))], aide: `Total : ${pluriel(s.bouteilles, 'bouteille')}` })),
      indicateur({ titre: estResponsable ? 'Ventes du jour' : `${portee}ventes du jour`, valeurs: parDevise(d.ventes),
        aide: `${pluriel(compter(d.ventes), 'vente')}, crédits compris` }),
      indicateur({ titre: estResponsable ? 'Encaissements du jour' : `${portee}encaissements du jour`, valeurs: parDevise(d.encaissements),
        aide: 'Argent reçu, remboursements de crédits compris' }),
      indicateur({ titre: 'Crédits en cours', valeurs: parDevise(d.credits),
        aide: `Reste à payer par les clients, sur ${pluriel(compter(d.credits), 'crédit')}` }),
      d.depenses && indicateur({ titre: 'Dépenses du jour', valeurs: parDevise(d.depenses), aide: pluriel(compter(d.depenses), 'dépense') })),
    tableau({
      titre: estResponsable ? 'Caisses' : 'Ma caisse',
      vide: 'Aucune caisse ouverte pour le moment.',
      lignes: d.caisses,
      colonnes: [
        { titre: 'Caisse', valeur: (c) => c.titulaire ?? 'Caisse principale' },
        { titre: 'État', valeur: (c) => (c.titulaire ? etiquette(...(ETATS[c.etat] ?? ['neutre', 'Fermée'])) : '—') },
        { titre: 'Solde', nombre: true, valeur: (c) => formaterMontant(c.solde, c.devise) },
      ],
    }),
    tableau({
      titre: 'Dernières opérations',
      vide: 'Aucune opération enregistrée.',
      lignes: d.operations,
      colonnes: [
        { titre: 'Date', valeur: (o) => formaterDate(o.date) },
        { titre: 'Opération', valeur: (o) => h('span', {}, TYPES[o.type], o.annulee && ' ', o.annulee && etiquette('erreur', 'Annulée')) },
        { titre: 'Référence', valeur: (o) => o.reference },
        { titre: 'Par', valeur: (o) => o.auteur },
        { titre: 'Montant', nombre: true, valeur: (o) => (o.montant ? formaterMontant(o.montant, o.devise) : '—') },
      ],
    }));
}
