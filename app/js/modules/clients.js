import { formaterDate, formaterJour, formaterMontant, jourKinshasa, lireMontant } from '../core/formats.js';
import { comparer } from '../core/montants.js';
import { bouton, champ, confirmer, etiquette, listePaginee, message, recapitulatif } from '../ui/composants.js';
import { h } from '../ui/dom.js';
import { champRecherche, modifierClient, texteDettes } from './choix-client.js';
import { chargerCaisses, creerMaCaisse, nomCaisse } from './commun-caisse.js';
import { montrerRecu } from './recu.js';
import { historiqueVentes } from './ventes.js';

async function pageListe(outils) {
  const zone = h('div', {});
  const filtre = champ({ libelle: 'Afficher', nom: 'filtre', options: [['tous', 'Tous les clients'], ['dettes', 'Clients qui ont une dette']] });
  const select = filtre.querySelector('select');
  const recherche = champRecherche({
    libelle: 'Nom ou téléphone', zone,
    chercher: (texte) => listePaginee({
      titre: 'Liste', vide: 'Aucun client trouvé.',
      charger: (debut, nombre) => outils.appeler('lister_clients', { p_recherche: texte, p_debiteurs: select.value === 'dettes', p_debut: debut, p_nombre: nombre }),
      colonnes: [
        { titre: 'Nom', valeur: (c) => h('a', { href: `#/clients/${c.id}` }, c.nom) },
        { titre: 'Téléphone', valeur: (c) => c.telephone ?? '—' },
        { titre: 'Reste à payer', nombre: true, valeur: (c) => texteDettes(c.dettes) || '—' },
        { titre: 'État', valeur: (c) => (!c.actif ? etiquette('neutre', 'Désactivé') : c.en_retard ? etiquette('erreur', 'En retard')
          : texteDettes(c.dettes) ? etiquette('alerte', 'Doit de l’argent') : etiquette('succes', 'À jour')) },
      ],
    }),
  });
  select.addEventListener('change', recherche.lancer);
  await recherche.lancer();
  return h('div', {},
    h('div', { class: 'entete-page' }, h('h1', {}, 'Clients et crédits'), bouton('Nouveau client', async () => {
      const nouveau = await modifierClient(outils);
      if (nouveau) location.hash = `#/clients/${nouveau.id}`;
    })),
    h('div', { class: 'colonnes filtres' }, recherche.element, filtre), zone);
}

async function encaisser(outils, fiche, credit, operation) {
  try {
    const maCaisse = await creerMaCaisse(outils);
    if (!await maCaisse.exiger(credit.currency)) return;
  } catch (erreur) {
    await confirmer({ titre: 'Encaissement impossible', contenu: message('alerte', erreur.message), bouton: 'J’ai compris', envoyer: () => {} });
    return;
  }
  const reste = formaterMontant(credit.remaining, credit.currency);
  const saisie = champ({ libelle: 'Montant reçu', nom: 'montant', inputmode: 'decimal' });
  let resultat;
  const fait = await confirmer({
    titre: 'Encaisser un remboursement',
    contenu: recapitulatif([['Client', fiche.nom], credit.sales && ['Vente', credit.sales.reference], ['Reste à payer', reste]]),
    champs: [saisie, bouton(`Tout payer : ${reste}`, () => { saisie.querySelector('input').value = credit.remaining.replace(/\.00$/, '').replace('.', ','); }, 'petit')],
    bouton: 'Enregistrer le remboursement',
    envoyer: async (v) => {
      const montant = lireMontant(v.montant, credit.currency);
      if (comparer(montant, credit.remaining) > 0) throw new Error(`Le remboursement dépasse la dette restante (${reste}).`);
      resultat = await operation({ p_credit_id: credit.id, p_currency: credit.currency, p_amount: montant });
    },
  });
  if (!fait) return;
  await outils.recharger(`Remboursement ${resultat.recu} enregistré.`);
  await montrerRecu(outils, 'remboursement', resultat.id);
}

async function annulerRemboursement(outils, p) {
  const operation = outils.operation('annuler_remboursement');
  const caisses = (await chargerCaisses(outils)).filter((c) => c.currency === p.currency);
  const fait = await confirmer({
    titre: `Annuler le remboursement ${p.reference} ?`,
    contenu: h('p', {}, h('strong', {}, formaterMontant(p.amount, p.currency)), ' sera rendu au client et sa dette augmentera d’autant.'),
    champs: [champ({ libelle: 'Motif', nom: 'motif', minlength: 3 }),
      champ({ libelle: 'Caisse qui rend l’argent', nom: 'caisse', options: caisses.map((c) => [c.id, nomCaisse(c)]) })],
    bouton: 'Annuler le remboursement',
    envoyer: (v) => operation({ p_payment_id: p.id, p_reason: v.motif, p_account_id: v.caisse }),
  });
  if (fait) await outils.recharger(`Remboursement ${p.reference} annulé.`);
}

async function changerStatut(outils, fiche, commercial) {
  const fait = await confirmer({
    titre: commercial ? 'Déclarer commercial de terrain ?' : 'Retirer le statut de commercial ?',
    contenu: h('p', {}, h('strong', {}, fiche.nom), commercial
      ? ' gagnera une bouteille par paquet payé, à partir de sa prochaine vente. Ses achats précédents ne comptent pas.'
      : ' ne gagnera plus de bonus sur ses prochaines ventes. Les bouteilles déjà gagnées restent à lui remettre.'),
    bouton: 'Confirmer',
    envoyer: () => outils.appeler('definir_commercial', { p_customer_id: fiche.id, p_commercial: commercial }),
  });
  if (fait) await outils.recharger(commercial ? 'Commercial enregistré.' : 'Statut de commercial retiré.');
}

async function pageFiche(outils, id) {
  const { client, lire, session } = outils;
  const responsable = session.compte.role !== 'seller';
  const peutEncaisser = responsable || session.compte.permissions.includes('remboursement.encaisser');
  const retour = h('p', {}, h('a', { href: '#/clients' }, '← Tous les clients'));
  const [fiche] = /^[0-9a-f-]{36}$/.test(id) ? await outils.appeler('lister_clients', { p_client_id: id }) : [];
  if (!fiche) return h('div', {}, retour, message('alerte', 'Client introuvable.'));

  // Partagée par toute la page : fermer puis rouvrir la fenêtre après une coupure ne compte pas deux fois.
  const rembourser = outils.operation('enregistrer_remboursement');
  const jour = jourKinshasa();
  const [[{ commercial }], credits, remboursements, achats] = await Promise.all([
    lire(client.from('customers').select('commercial').eq('id', id)),
    listePaginee({
      titre: 'Crédits', vide: 'Aucun crédit.',
      charger: (debut, nombre) => lire(client.from('credits').select('id, currency, initial_amount::text, repaid_amount::text, remaining::text, cancelled, due_date, created_at, sales(reference)')
        .eq('customer_id', id).order('created_at', { ascending: false }).order('id').range(debut, debut + nombre - 1)),
      colonnes: [
        { titre: 'Date', valeur: (c) => formaterDate(c.created_at) },
        { titre: 'Vente', valeur: (c) => c.sales?.reference ?? 'Autre vendeur' },
        { titre: 'Dette de départ', nombre: true, valeur: (c) => formaterMontant(c.initial_amount, c.currency) },
        { titre: 'Remboursé', nombre: true, valeur: (c) => formaterMontant(c.repaid_amount, c.currency) },
        { titre: 'Reste', nombre: true, valeur: (c) => formaterMontant(c.remaining, c.currency) },
        { titre: 'État', valeur: (c) => {
          if (c.cancelled) return etiquette('neutre', 'Annulé');
          if (comparer(c.remaining, '0') === 0) return etiquette('succes', 'Payé');
          const retard = c.due_date && c.due_date < jour;
          return etiquette(retard ? 'erreur' : 'alerte', c.due_date ? `${retard ? 'En retard, prévu' : 'Prévu'} le ${formaterJour(c.due_date)}` : 'En cours');
        } },
        peutEncaisser && { titre: 'Action', valeur: (c) => (comparer(c.remaining, '0') > 0 ? bouton('Encaisser', () => encaisser(outils, fiche, c, rembourser), 'petit') : '—') },
      ].filter(Boolean),
    }),
    listePaginee({
      titre: responsable ? 'Remboursements' : 'Remboursements que j’ai encaissés', vide: 'Aucun remboursement.',
      charger: (debut, nombre) => lire(client.from('payments').select('id, reference, currency, amount::text, debt_after::text, paid_at, cancelled_at, cancel_reason, profiles!received_by(full_name), credits!inner(customer_id)')
        .eq('kind', 'repayment').eq('credits.customer_id', id).order('paid_at', { ascending: false }).order('id').range(debut, debut + nombre - 1)),
      colonnes: [
        { titre: 'Reçu', valeur: (p) => p.reference },
        { titre: 'Date', valeur: (p) => formaterDate(p.paid_at) },
        responsable && { titre: 'Encaissé par', valeur: (p) => p.profiles.full_name },
        { titre: 'Montant', nombre: true, valeur: (p) => formaterMontant(p.amount, p.currency) },
        { titre: 'Reste après', nombre: true, valeur: (p) => formaterMontant(p.debt_after, p.currency) },
        { titre: 'État', valeur: (p) => (p.cancelled_at ? h('span', {}, etiquette('erreur', 'Annulé'), ' ', h('small', {}, p.cancel_reason)) : etiquette('succes', 'Encaissé')) },
        { titre: 'Actions', valeur: (p) => h('div', { class: 'actions' }, bouton('Reçu', () => montrerRecu(outils, 'remboursement', p.id), 'petit'),
          responsable && !p.cancelled_at && bouton('Annuler', () => annulerRemboursement(outils, p), 'petit')) },
      ].filter(Boolean),
    }),
    historiqueVentes(outils, { titre: responsable ? 'Achats' : 'Achats enregistrés par moi', vide: 'Aucun achat.', clientId: id }),
  ]);
  return h('div', {}, retour,
    h('div', { class: 'entete-page' }, h('h1', {}, fiche.nom), responsable && bouton('Modifier la fiche', async () => {
      if (await modifierClient(outils, fiche)) await outils.recharger('Fiche enregistrée.');
    })),
    h('section', { class: 'carte' }, h('h2', {}, 'Reste à payer'),
      h('p', { class: 'valeur' }, texteDettes(fiche.dettes) || 'Aucune dette'),
      h('p', { class: 'aide' }, [fiche.telephone, fiche.adresse, fiche.notes].filter(Boolean).join(' · ') || 'Aucune coordonnée enregistrée.'),
      !fiche.actif && etiquette('neutre', 'Désactivé'),
      commercial && h('p', {}, etiquette('succes', 'Commercial de terrain'), ' ', h('a', { href: '#/commerciaux' }, 'Voir ses bonus')),
      responsable && bouton(commercial ? 'Retirer le statut de commercial' : 'Déclarer commercial', () => changerStatut(outils, fiche, !commercial), 'petit')),
    credits, remboursements, achats);
}

export const afficher = (outils, id) => (id ? pageFiche(outils, id) : pageListe(outils));
