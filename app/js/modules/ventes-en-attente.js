// Ventes hors connexion : celles de cet appareil, et les refus à résoudre par un responsable.
import { formaterDate, formaterMontant, repere } from '../core/formats.js';
import { bouton, champ, confirmer, etiquette, message, tableau } from '../ui/composants.js';
import { h } from '../ui/dom.js';
import { montrerRecu, montrerRecuProvisoire } from './recu.js';

const ETATS = { attente: ['alerte', 'En attente d’envoi'], refusee: ['erreur', 'Refusée, à résoudre'], ecartee: ['neutre', 'Écartée'], enregistree: ['succes', 'Enregistrée'] };
const accorder = (n, mot) => `${n} ${mot}${n > 1 ? 's' : ''}`;

/** Ventes gardées sur cet appareil ; se met à jour pendant l'envoi. */
export async function ventesDeCetAppareil(outils) {
  const { file, reseau } = outils;
  const zone = h('div', { 'aria-live': 'polite' });
  async function dessiner() {
    const [liste, etat] = await Promise.all([file.miennes(), file.resumer()]);
    if (liste.length === 0) { zone.replaceChildren(); return; }
    const envoyer = bouton(etat.envoi ? 'Envoi en cours…' : 'Envoyer maintenant', async () => { await reseau.verifier(); await file.synchroniser(); }, 'petit');
    envoyer.disabled = etat.envoi;
    zone.replaceChildren(tableau({
      titre: 'Ventes hors connexion de cet appareil', lignes: liste,
      colonnes: [
        { titre: 'Repère', valeur: (v) => v.reference ?? repere(v.cle) },
        { titre: 'Date', valeur: (v) => formaterDate(v.args.p_sold_at) },
        { titre: 'Articles', valeur: (v) => v.affichage.lignes.map((l) => accorder(l.quantite, l.mot)).join(', ') },
        { titre: 'Total', nombre: true, valeur: (v) => formaterMontant(v.args.p_expected_total, v.args.p_currency) },
        { titre: 'État', valeur: (v) => h('span', {}, etiquette(...ETATS[v.etat]), v.message && ' ', v.message && h('small', {}, v.message)) },
        { titre: 'Actions', valeur: (v) => (v.etat === 'enregistree' ? bouton('Reçu', () => montrerRecu(outils, 'vente', v.id), 'petit')
          : v.etat === 'attente' ? bouton('Reçu provisoire', () => montrerRecuProvisoire(outils, v), 'petit') : '—') },
      ],
      pied: [etat.refusees > 0 && h('p', { class: 'aide' }, 'Une vente refusée n’est pas comptée. Prévenez un responsable : il l’enregistre après avoir corrigé la cause, ou l’écarte.'),
        etat.attente + etat.refusees > 0 && h('div', { class: 'actions' }, envoyer)],
    }));
  }
  let montree = false;
  const arreter = file.surChangement(() => {
    montree ||= zone.isConnected;
    if (montree && !zone.isConnected) arreter();
    else dessiner().catch(() => {});
  });
  try { await dessiner(); } catch { zone.replaceChildren(message('alerte', 'Cet appareil ne permet pas de garder des ventes hors connexion.')); }
  return zone;
}

/** Pour les responsables : refus signalés par tous les appareils. */
export async function ventesRefusees(outils, produits) {
  const { client, lire } = outils;
  const refus = await lire(client.from('refused_sales').select('id, user_id, currency, expected_total::text, items, sold_at, message, profiles!user_id(full_name)')
    .is('resolved_at', null).order('sold_at'));
  if (refus.length === 0) return null;
  const operation = outils.operation('resoudre_vente_refusee');
  const noms = new Map(produits.map((p) => [p.id, p.name]));
  const montant = (r) => formaterMontant(r.expected_total, r.currency);

  async function enregistrer(r) {
    let resultat;
    const fait = await confirmer({
      titre: 'Enregistrer cette vente ?',
      contenu: h('p', {}, `${montant(r)} entreront dans la caisse de ${r.profiles.full_name}, à la date du ${formaterDate(r.sold_at)}. Corrigez d’abord la cause du refus : ${r.message}`),
      bouton: 'Enregistrer la vente',
      envoyer: async () => { resultat = await operation({ p_id: r.id, p_decision: 'recorded', p_reason: null }); },
    });
    if (fait) await outils.recharger(`Vente ${resultat.reference} enregistrée.`);
  }
  async function ecarter(r) {
    const fait = await confirmer({
      titre: 'Écarter cette vente ?',
      contenu: h('p', {}, `La vente de ${montant(r)} ne sera jamais enregistrée. Si le client a payé et emporté l’eau, ressaisissez-la d’abord normalement.`),
      champs: [champ({ libelle: 'Motif', nom: 'motif', minlength: 3 })],
      bouton: 'Écarter la vente',
      envoyer: (v) => operation({ p_id: r.id, p_decision: 'dismissed', p_reason: v.motif }),
    });
    if (fait) await outils.recharger('Vente écartée.');
  }
  return tableau({
    titre: 'Ventes hors connexion refusées', lignes: refus,
    colonnes: [
      { titre: 'Repère', valeur: (r) => repere(r.id) },
      { titre: 'Date', valeur: (r) => formaterDate(r.sold_at) },
      { titre: 'Vendeur', valeur: (r) => r.profiles.full_name },
      { titre: 'Articles', valeur: (r) => r.items.map((i) => [i.packs > 0 && accorder(i.packs, 'paquet'), i.bottles > 0 && accorder(i.bottles, 'bouteille'), noms.size > 1 && noms.get(i.product_id)].filter(Boolean).join(' ')).join(', ') },
      { titre: 'Total', nombre: true, valeur: montant },
      { titre: 'Refus', valeur: (r) => r.message },
      { titre: 'Actions', valeur: (r) => h('div', { class: 'actions' }, bouton('Enregistrer', () => enregistrer(r), 'petit'), bouton('Écarter', () => ecarter(r), 'petit')) },
    ],
    pied: h('p', { class: 'aide' }, 'Ces ventes ne sont pas comptées. La caisse concernée ne peut pas être clôturée avant votre décision.'),
  });
}
