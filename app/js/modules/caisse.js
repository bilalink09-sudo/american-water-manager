import { formaterDate, formaterJour, formaterMontant, jourKinshasa, lireMontant, lireTaux } from '../core/formats.js';
import { comparer, convertir, soustraire } from '../core/montants.js';
import { bouton, champ, chargement, confirmer, DEVISES, etiquette, formulaire, listePaginee, message, ouvrirFenetre, recapitulatif, tableau, zoneFiltree } from '../ui/composants.js';
import { h } from '../ui/dom.js';
import { chargerCaisses, creerMaCaisse, nomCaisse, nomDevise } from './commun-caisse.js';

const TYPES = {
  sale: 'Vente', sale_cancel: 'Annulation de vente', repayment: 'Remboursement reçu', repayment_cancel: 'Annulation de remboursement',
  expense: 'Dépense', expense_cancel: 'Annulation de dépense', purchase: 'Achat', purchase_cancel: 'Annulation d’achat',
  transfer: 'Transfert', exchange: 'Change', deposit: 'Apport', withdrawal: 'Retrait',
  closing_gap: 'Écart de clôture', closing_transfer: 'Versement à la clôture', reopening: 'Réouverture', correction: 'Correction après contrôle',
};
const estResponsable = ({ session }) => session.compte.role !== 'seller';
const signe = (montant, devise) => `${montant.startsWith('-') || !/[1-9]/.test(montant) ? '' : '+'}${formaterMontant(montant, devise)}`;
const etiquetteEcart = (ecart, devise) => (/[1-9]/.test(ecart) ? etiquette('erreur', signe(ecart, devise)) : etiquette('succes', 'Aucun'));
const titulaire = (compte) => compte?.profiles?.full_name ?? (compte && !compte.user_id ? 'Caisse principale' : 'Ma caisse');

function onglets(outils, actif) {
  const liens = [[undefined, 'Caisses'], ['mouvements', 'Mouvements'], ['clotures', 'Clôtures'],
    ...(estResponsable(outils) ? [['change', 'Change'], ['controles', 'Contrôles']] : [])];
  return h('div', { class: 'onglets', role: 'navigation', 'aria-label': 'Caisse' },
    liens.map(([detail, texte]) => h('a', { href: `#/caisse${detail ? `/${detail}` : ''}`, 'aria-current': detail === actif && 'page' }, texte)));
}

const lignesResume = (r) => recapitulatif([
  ['Solde à l’ouverture', formaterMontant(r.ouverture, r.devise)],
  ...r.mouvements.map((m) => [`${TYPES[m.type]} (${m.nombre})`, signe(m.montant, r.devise)]),
]);

// ------------------------------------------------------------ comptage

async function compter(outils, session, nom) {
  const { client, lire, appeler, file } = outils;
  // Compter maintenant ferait apparaître un faux écart, puis refuser ces ventes.
  const retenues = session.user_id === outils.session.compte.id
    ? (await file.miennes().catch(() => [])).filter((v) => ['attente', 'refusee'].includes(v.etat) && v.args.p_currency === session.currency).length : 0;
  if (retenues > 0) {
    const fenetre = ouvrirFenetre('Comptage impossible pour le moment', h('p', {}, `${retenues} vente${retenues > 1 ? 's' : ''} hors connexion de cet appareil ${retenues > 1 ? 'ne sont pas encore enregistrées' : 'n’est pas encore enregistrée'}. Envoyez-${retenues > 1 ? 'les' : 'la'} ou faites-${retenues > 1 ? 'les' : 'la'} résoudre dans la page Ventes, puis comptez.`));
    fenetre.element.append(bouton('Fermer', () => fenetre.element.close(), 'large'));
    return;
  }
  let annonce = null;
  const fait = await confirmer({
    titre: `Compter ${nom}`,
    contenu: h('p', {}, 'Comptez tout l’argent présent. Après l’envoi, la caisse est figée jusqu’à la validation d’un responsable.'),
    champs: [
      champ({ libelle: `Montant compté en ${nomDevise(session.currency)}`, nom: 'montant', inputmode: 'decimal', aide: 'Indiquez 0 si la caisse est vide.' }),
      champ({ libelle: 'Observation', nom: 'note', facultatif: true }),
    ],
    bouton: 'Envoyer le comptage',
    envoyer: async (v) => {
      const montant = lireMontant(v.montant, session.currency, { zero: true });
      const [{ balance }] = await lire(client.from('cash_accounts').select('balance::text').eq('id', session.account_id));
      const ecart = soustraire(montant, balance);
      if (comparer(montant, balance) !== 0 && annonce !== `${montant} ${balance}`) {
        annonce = `${montant} ${balance}`;
        throw new Error(`Écart de ${signe(ecart, session.currency)} : ${formaterMontant(balance, session.currency)} attendus. Recomptez. Si le montant est exact, expliquez l’écart si possible, puis envoyez de nouveau.`);
      }
      try {
        await appeler('compter_caisse', { p_session_id: session.id, p_counted: montant, p_notes: v.note || null });
      } catch (erreur) {
        if (erreur.code === 'etat_caisse') throw new Error('Cette caisse a déjà été comptée ou clôturée. Fermez cette fenêtre et rouvrez la page.', { cause: erreur });
        throw erreur;
      }
    },
  });
  if (fait) await outils.recharger('Comptage envoyé. Un responsable doit le valider.');
}

async function valider(outils, s, operation) {
  const resume = await outils.appeler('resumer_session', { p_session_id: s.id });
  const theorique = s.cash_accounts.balance;
  const ecart = soustraire(s.counted_amount, theorique);
  const aExpliquer = comparer(s.counted_amount, theorique) !== 0 && !s.count_notes;
  const montant = (m) => formaterMontant(m, s.currency);
  let resultat;
  const fait = await confirmer({
    titre: `Valider la clôture de ${s.profiles.full_name}`,
    contenu: h('div', {}, lignesResume(resume), recapitulatif([
      ['Journée', formaterJour(s.business_date)], ['Solde théorique', montant(theorique)], ['Montant compté', montant(s.counted_amount)],
      ['Écart', etiquetteEcart(ecart, s.currency)], s.count_notes && ['Observation du comptage', s.count_notes],
    ])),
    champs: [
      champ({ libelle: 'Fonds laissé dans cette caisse', nom: 'fonds', inputmode: 'decimal', facultatif: true, aide: 'Vide = tout est versé à la caisse principale.' }),
      champ({ libelle: aExpliquer ? 'Explication de l’écart' : 'Observation', nom: 'note', facultatif: !aExpliquer }),
    ],
    bouton: 'Valider la clôture',
    envoyer: async (v) => {
      const fonds = v.fonds.trim() ? lireMontant(v.fonds, s.currency, { zero: true }) : '0';
      if (comparer(fonds, s.counted_amount) > 0) throw new Error('Le fonds laissé dépasse le montant compté.');
      resultat = await operation({ p_session_id: s.id, p_expected_theoretical: theorique, p_float_left: fonds, p_notes: v.note || null });
    },
  });
  if (fait) await outils.recharger(`Clôture validée. ${formaterMontant(resultat.verse, resultat.devise)} versés à la caisse principale.`);
}

async function renvoyer(outils, s) {
  const fait = await confirmer({
    titre: `Renvoyer le comptage de ${s.profiles.full_name} ?`,
    contenu: h('p', {}, 'La caisse redevient ouverte et devra être recomptée.'),
    champs: [champ({ libelle: 'Motif', nom: 'motif', minlength: 3 })],
    bouton: 'Renvoyer le comptage',
    envoyer: (v) => outils.appeler('renvoyer_comptage', { p_session_id: s.id, p_reason: v.motif }),
  });
  if (fait) await outils.recharger('Comptage renvoyé.');
}

// ------------------------------------------------------------ caisses

function carteMaCaisse(outils, maCaisse, devise, session, resume) {
  const nom = `Ma caisse ${nomDevise(devise)}`;
  const ouvrir = bouton('Ouvrir ma caisse', async () => { if (await maCaisse.exiger(devise)) await outils.recharger(`${nom} est ouverte.`); }, 'principal');
  const contenu = !session ? [h('p', { class: 'aide' }, 'Fermée.'), maCaisse.blocage(devise) ? h('p', {}, 'Clôturez d’abord votre caisse en retard.') : ouvrir] : [
    h('p', {}, etiquette(session.status === 'open' ? 'succes' : 'alerte', session.status === 'open' ? 'Ouverte' : 'À valider'), ` Journée du ${formaterJour(session.business_date)}`),
    session.business_date < jourKinshasa() && message('alerte', 'Cette journée n’est pas clôturée : vos ventes sont bloquées.'),
    lignesResume(resume),
    h('p', { class: 'valeur' }, `Solde théorique : ${formaterMontant(resume.solde, devise)}`),
    session.status === 'open' ? bouton('Compter pour clôturer', () => compter(outils, session, nom.replace('Ma', 'ma')), 'principal')
      : h('p', { class: 'aide' }, `Compté : ${formaterMontant(session.counted_amount, devise)}. En attente de validation par un responsable.`),
  ];
  return h('section', { class: 'carte' }, h('h2', {}, nom), contenu);
}

function cartePrincipale(outils, caisse, caisses, operations) {
  const { id, currency: devise, balance } = caisse;
  const autres = caisses.filter((c) => c.user_id && c.currency === devise);
  const termine = (texte) => outils.recharger(texte);
  const montantLu = (v) => lireMontant(v.montant, devise);
  const saisie = () => champ({ libelle: `Montant en ${nomDevise(devise)}`, nom: 'montant', inputmode: 'decimal' });

  async function transferer() {
    const fait = await confirmer({
      titre: `Transférer des ${nomDevise(devise)}`,
      contenu: h('p', {}, `Caisse principale : ${formaterMontant(balance, devise)}.`),
      champs: [champ({ libelle: 'Transfert', nom: 'sens', options: autres.flatMap((c) => [[`vers ${c.id}`, `Vers : ${nomCaisse(c)}`], [`depuis ${c.id}`, `Depuis : ${nomCaisse(c)}`]]) }),
        saisie(), champ({ libelle: 'Motif', nom: 'motif', minlength: 3 })],
      bouton: 'Transférer',
      envoyer: (v) => {
        const [sens, autre] = v.sens.split(' ');
        const [de, vers] = sens === 'vers' ? [id, autre] : [autre, id];
        return operations.transfert({ p_from_account: de, p_to_account: vers, p_currency: devise, p_amount: montantLu(v), p_reason: v.motif });
      },
    });
    if (fait) await termine('Transfert enregistré.');
  }
  async function externe() {
    const fait = await confirmer({
      titre: `Apport ou retrait en ${nomDevise(devise)}`,
      contenu: h('p', {}, 'Argent qui entre dans l’activité ou qui en sort : fonds de départ, banque, propriétaire. Une dépense s’enregistre dans la page Dépenses.'),
      champs: [champ({ libelle: 'Opération', nom: 'sens', options: [['', 'Apport (entrée)'], ['-', 'Retrait (sortie)']], required: false }), saisie(), champ({ libelle: 'Motif', nom: 'motif', minlength: 3 })],
      bouton: 'Enregistrer',
      envoyer: (v) => operations.externe({ p_currency: devise, p_amount: v.sens + montantLu(v), p_reason: v.motif }),
    });
    if (fait) await termine('Opération enregistrée.');
  }
  async function controler() {
    let resultat;
    const fait = await confirmer({
      titre: `Contrôler la caisse principale ${nomDevise(devise)}`,
      contenu: h('p', {}, 'Solde théorique : ', h('strong', {}, formaterMontant(balance, devise)), '. L’écart éventuel est enregistré ; seul le super administrateur peut ensuite corriger le solde.'),
      champs: [champ({ libelle: 'Montant compté', nom: 'montant', inputmode: 'decimal' }), champ({ libelle: 'Observation', nom: 'note', facultatif: true, aide: 'Obligatoire en cas d’écart.' })],
      bouton: 'Enregistrer le contrôle',
      envoyer: async (v) => {
        const montant = lireMontant(v.montant, devise, { zero: true });
        if (comparer(montant, balance) !== 0 && !v.note.trim()) throw new Error(`Écart de ${signe(soustraire(montant, balance), devise)} : recomptez ou expliquez-le.`);
        resultat = await operations.controle({ p_currency: devise, p_expected_theoretical: balance, p_counted: montant, p_notes: v.note || null });
      },
    });
    if (fait) await termine(/[1-9]/.test(resultat.ecart) ? `Contrôle enregistré avec un écart de ${signe(resultat.ecart, devise)}.` : 'Contrôle enregistré, aucun écart.');
  }
  return h('section', { class: 'carte' }, h('h2', {}, `Caisse principale ${nomDevise(devise)}`),
    h('p', { class: 'valeur' }, formaterMontant(balance, devise)),
    h('div', { class: 'actions' }, autres.length > 0 && bouton('Transférer', transferer, 'petit'), bouton('Apport ou retrait', externe, 'petit'), bouton('Contrôler', controler, 'petit')),
    autres.length === 0 && h('p', { class: 'aide' }, 'Un transfert demande qu’une caisse d’utilisateur soit ouverte dans cette devise.'));
}

async function pageCaisses(outils) {
  const { client, lire, session } = outils;
  const responsable = estResponsable(outils);
  const [maCaisse, sessions, caisses] = await Promise.all([
    creerMaCaisse(outils),
    lire(client.from('cash_sessions').select('id, account_id, user_id, currency, business_date, status, counted_amount::text, count_notes, profiles!user_id(full_name), cash_accounts(balance::text)')
      .neq('status', 'closed').order('business_date').order('opened_at')),
    responsable ? chargerCaisses(outils) : [],
  ]);
  const miennes = await Promise.all(DEVISES.map(async ([devise]) => {
    const mienne = sessions.find((s) => s.user_id === session.compte.id && s.currency === devise);
    return carteMaCaisse(outils, maCaisse, devise, mienne, mienne && await outils.appeler('resumer_session', { p_session_id: mienne.id }));
  }));
  if (!responsable) return h('div', { class: 'colonnes' }, miennes);

  // Partagées par la page : fermer puis rouvrir une fenêtre après une coupure ne compte pas deux fois.
  const operations = { transfert: outils.operation('transferer_fonds'), externe: outils.operation('mouvement_externe'),
    controle: outils.operation('controler_caisse_principale'), cloture: outils.operation('valider_cloture') };
  const jour = jourKinshasa();
  return h('div', {},
    tableau({
      titre: 'Caisses à clôturer', vide: 'Aucune caisse d’utilisateur ouverte.', lignes: sessions,
      colonnes: [
        { titre: 'Caisse', valeur: (s) => `${s.profiles.full_name} (${nomDevise(s.currency)})` },
        { titre: 'Journée', valeur: (s) => h('span', {}, formaterJour(s.business_date), s.business_date < jour && ' ', s.business_date < jour && etiquette('erreur', 'En retard')) },
        { titre: 'Solde théorique', nombre: true, valeur: (s) => formaterMontant(s.cash_accounts.balance, s.currency) },
        { titre: 'Compté', nombre: true, valeur: (s) => (s.status === 'counted' ? formaterMontant(s.counted_amount, s.currency) : '—') },
        { titre: 'Écart', valeur: (s) => (s.status === 'counted' ? etiquetteEcart(soustraire(s.counted_amount, s.cash_accounts.balance), s.currency) : '—') },
        { titre: 'Actions', valeur: (s) => h('div', { class: 'actions' }, s.status === 'counted'
          ? [bouton('Valider', () => valider(outils, s, operations.cloture), 'petit'), bouton('Renvoyer', () => renvoyer(outils, s), 'petit')]
          : bouton('Compter', () => compter(outils, s, `la caisse de ${s.profiles.full_name}`), 'petit')) },
      ],
    }),
    h('div', { class: 'colonnes' }, caisses.filter((c) => !c.user_id).map((c) => cartePrincipale(outils, c, caisses, operations))),
    h('div', { class: 'colonnes' }, miennes));
}

// ------------------------------------------------------------ historiques

const champsPeriode = () => [champ({ libelle: 'Du', nom: 'du', type: 'date', required: false }), champ({ libelle: 'Au', nom: 'au', type: 'date', required: false }),
  champ({ libelle: 'Devise', nom: 'devise', required: false, options: [['', 'Toutes'], ...DEVISES] })];

/** Applique la période (journées de Kinshasa) et la devise à une lecture. */
function filtrer(requete, v, colonne = 'created_at') {
  let r = requete;
  if (v.du) r = r.gte(colonne, `${v.du}T00:00:00+01:00`);
  if (v.au) r = r.lte(colonne, `${v.au}T23:59:59.999999+01:00`);
  return v.devise ? r.eq('currency', v.devise) : r;
}

async function pageMouvements(outils) {
  const { client, lire } = outils;
  const comptes = estResponsable(outils) ? await lire(client.from('cash_accounts').select('id, user_id, currency, profiles(full_name)').order('created_at')) : [];
  const caisse = 'user_id, profiles(full_name)';
  return zoneFiltree([...champsPeriode(),
    ...(comptes.length > 0 ? [champ({ libelle: 'Caisse', nom: 'caisse', required: false, options: [['', 'Toutes'], ...comptes.map((c) => [c.id, `${titulaire(c)} (${nomDevise(c.currency)})`])] })] : []),
  ], (v) => listePaginee({
    titre: 'Mouvements', vide: 'Aucun mouvement.',
    charger: (debut, nombre) => {
      const r = filtrer(client.from('cash_movements').select(`id, type, currency, amount::text, balance_after::text, reason, created_at, profiles(full_name),
        compte:cash_accounts!account_id(${caisse}), autre:cash_accounts!counterpart_account_id(${caisse}),
        sales(reference), payments(reference), expenses(reference, label), purchases(reference), currency_exchanges(reference)`), v);
      return lire((v.caisse ? r.eq('account_id', v.caisse) : r).order('id', { ascending: false }).range(debut, debut + nombre - 1));
    },
    colonnes: [
      { titre: 'Date', valeur: (m) => formaterDate(m.created_at) },
      comptes.length > 0 && { titre: 'Caisse', valeur: (m) => titulaire(m.compte) },
      { titre: 'Mouvement', valeur: (m) => TYPES[m.type] },
      { titre: 'Référence ou motif', valeur: (m) => [m.sales?.reference ?? m.payments?.reference ?? m.expenses?.reference ?? m.purchases?.reference ?? m.currency_exchanges?.reference,
        m.expenses?.label, m.autre && titulaire(m.autre), m.reason].filter(Boolean).join(' · ') || '—' },
      comptes.length > 0 && { titre: 'Par', valeur: (m) => m.profiles.full_name },
      { titre: 'Montant', nombre: true, valeur: (m) => signe(m.amount, m.currency) },
      { titre: 'Solde après', nombre: true, valeur: (m) => formaterMontant(m.balance_after, m.currency) },
    ].filter(Boolean),
  }));
}

async function detailSession(outils, c) {
  const zone = h('div', {}, chargement());
  const fenetre = ouvrirFenetre('Détail de la caisse', zone);
  fenetre.element.append(bouton('Fermer', () => fenetre.element.close(), 'large'));
  try {
    zone.replaceChildren(lignesResume(await outils.appeler('resumer_session', { p_session_id: c.session_id })), h('p', { class: 'aide' }, `Observation : ${c.notes ?? 'aucune'}`));
  } catch (erreur) {
    zone.replaceChildren(message('erreur', erreur.message));
  }
  await fenetre.fermee;
}

async function rouvrir(outils, c, operation) {
  const fait = await confirmer({
    titre: 'Rouvrir cette caisse ?',
    contenu: h('p', {}, 'Opération exceptionnelle, inscrite au journal d’audit. L’argent versé revient de la caisse principale et la caisse devra être recomptée et validée.'),
    champs: [champ({ libelle: 'Motif', nom: 'motif', minlength: 3 })],
    bouton: 'Rouvrir la caisse',
    envoyer: (v) => operation({ p_session_id: c.session_id, p_reason: v.motif }),
  });
  if (fait) await outils.recharger('Caisse rouverte.');
}

function pageClotures(outils) {
  const { client, lire, session } = outils;
  const responsable = estResponsable(outils);
  const operation = outils.operation('rouvrir_caisse');
  return zoneFiltree(champsPeriode(), (v) => listePaginee({
    titre: 'Clôtures', vide: 'Aucune clôture.',
    charger: (debut, nombre) => lire(filtrer(client.from('cash_closings').select(`id, session_id, currency, theoretical_amount::text, counted_amount::text, gap::text, transferred_amount::text,
      notes, validated_at, reopened_at, reopen_reason, compteur:profiles!counted_by(full_name), valideur:profiles!validated_by(full_name), cash_sessions(business_date, profiles!user_id(full_name))`), v, 'validated_at')
      .order('validated_at', { ascending: false }).order('id').range(debut, debut + nombre - 1)),
    colonnes: [
      { titre: 'Journée', valeur: (c) => formaterJour(c.cash_sessions.business_date) },
      responsable && { titre: 'Caisse', valeur: (c) => c.cash_sessions.profiles.full_name },
      { titre: 'Théorique', nombre: true, valeur: (c) => formaterMontant(c.theoretical_amount, c.currency) },
      { titre: 'Compté', nombre: true, valeur: (c) => formaterMontant(c.counted_amount, c.currency) },
      { titre: 'Écart', valeur: (c) => etiquetteEcart(c.gap, c.currency) },
      { titre: 'Versé', nombre: true, valeur: (c) => formaterMontant(c.transferred_amount, c.currency) },
      responsable && { titre: 'Compté par', valeur: (c) => c.compteur.full_name },
      { titre: 'Validé', valeur: (c) => `${formaterDate(c.validated_at)}${c.valideur ? ` par ${c.valideur.full_name}` : ''}` },
      { titre: 'Actions', valeur: (c) => h('div', { class: 'actions' }, c.reopened_at && h('span', {}, etiquette('alerte', 'Rouverte'), ' ', h('small', {}, c.reopen_reason)),
        bouton('Détail', () => detailSession(outils, c), 'petit'),
        session.compte.role === 'super_admin' && !c.reopened_at && bouton('Rouvrir', () => rouvrir(outils, c, operation), 'petit')) },
    ].filter(Boolean),
  }));
}

async function pageChange(outils) {
  const { client, lire } = outils;
  const principales = (await chargerCaisses(outils)).filter((c) => !c.user_id);
  const de = (devise) => principales.find((c) => c.currency === devise);
  const operation = outils.operation('enregistrer_change');
  const historique = await listePaginee({
    titre: 'Historique', vide: 'Aucun change enregistré.',
    charger: (debut, nombre) => lire(client.from('currency_exchanges').select('id, reference, from_currency, to_currency, from_amount::text, to_amount::text, rate::text, created_at, profiles(full_name)')
      .order('created_at', { ascending: false }).order('id').range(debut, debut + nombre - 1)),
    colonnes: [
      { titre: 'Référence', valeur: (c) => c.reference }, { titre: 'Date', valeur: (c) => formaterDate(c.created_at) },
      { titre: 'Sorti', nombre: true, valeur: (c) => formaterMontant(c.from_amount, c.from_currency) },
      { titre: 'Taux (FC pour 1 USD)', nombre: true, valeur: (c) => c.rate.replace(/\.?0+$/, '').replace('.', ',') },
      { titre: 'Entré', nombre: true, valeur: (c) => formaterMontant(c.to_amount, c.to_currency) },
      { titre: 'Par', valeur: (c) => c.profiles.full_name },
    ],
  });
  return h('div', {},
    h('section', { class: 'carte' }, h('h2', {}, 'Nouveau change'),
      h('p', { class: 'aide' }, `Entre les caisses principales : ${principales.map((c) => formaterMontant(c.balance, c.currency)).join(' et ')}. Pour corriger une erreur, enregistrez le change inverse au même taux.`),
      formulaire({
        champs: h('div', { class: 'colonnes' },
          champ({ libelle: 'Sens', nom: 'devise', options: [['CDF', 'FC vers USD'], ['USD', 'USD vers FC']] }),
          champ({ libelle: 'Montant donné', nom: 'montant', inputmode: 'decimal' }),
          champ({ libelle: 'Taux : FC pour 1 USD', nom: 'taux', inputmode: 'decimal' })),
        bouton: 'Vérifier le change',
        envoyer: async (v) => {
          const montant = lireMontant(v.montant, v.devise);
          const taux = lireTaux(v.taux);
          const vers = v.devise === 'CDF' ? 'USD' : 'CDF';
          let resultat;
          const fait = await confirmer({
            titre: 'Confirmer le change',
            contenu: recapitulatif([['Sort de la caisse principale', formaterMontant(montant, v.devise)], ['Taux', `1 USD = ${taux.replace('.', ',')} FC`],
              ['Entre en caisse principale', formaterMontant(convertir(montant, v.devise, taux), vers)]]),
            bouton: 'Enregistrer le change',
            envoyer: async () => { resultat = await operation({ p_from_account: de(v.devise).id, p_to_account: de(vers).id, p_from_currency: v.devise, p_from_amount: montant, p_rate: taux }); },
          });
          if (fait) await outils.recharger(`Change ${resultat.reference} enregistré : ${formaterMontant(resultat.converti, resultat.devise)} reçus.`);
        },
      })), historique);
}

async function corriger(outils, c, operation) {
  let resultat;
  const fait = await confirmer({
    titre: 'Corriger le solde de la caisse principale ?',
    contenu: h('p', {}, 'Le solde sera modifié de ', h('strong', {}, signe(c.gap, c.currency)), ', l’écart constaté le ', formaterDate(c.created_at), '. La correction est définitive et inscrite au journal d’audit.'),
    champs: [champ({ libelle: 'Motif', nom: 'motif', minlength: 3 })],
    bouton: 'Corriger le solde',
    envoyer: async (v) => { resultat = await operation({ p_control_id: c.id, p_reason: v.motif }); },
  });
  if (fait) await outils.recharger(`Solde corrigé : ${formaterMontant(resultat.solde, resultat.devise)}.`);
}

async function pageControles(outils) {
  const { client, lire, session } = outils;
  const operation = outils.operation('corriger_caisse_principale');
  // Seul le dernier contrôle de chaque devise peut être corrigé.
  const derniers = (await Promise.all(DEVISES.map(([d]) => lire(client.from('cash_controls').select('id').eq('currency', d).order('created_at', { ascending: false }).limit(1))))).flat().map((c) => c.id);
  const corrigeable = (c) => session.compte.role === 'super_admin' && derniers.includes(c.id) && /[1-9]/.test(c.gap);
  return zoneFiltree(champsPeriode(), (v) => listePaginee({
    titre: 'Contrôles de la caisse principale', vide: 'Aucun contrôle enregistré.',
    charger: (debut, nombre) => lire(filtrer(client.from('cash_controls').select('id, currency, theoretical_amount::text, counted_amount::text, gap::text, notes, created_at, profiles(full_name), cash_corrections(reason, profiles(full_name))'), v)
      .order('created_at', { ascending: false }).order('id').range(debut, debut + nombre - 1)),
    colonnes: [
      { titre: 'Date', valeur: (c) => formaterDate(c.created_at) }, { titre: 'Par', valeur: (c) => c.profiles.full_name },
      { titre: 'Théorique', nombre: true, valeur: (c) => formaterMontant(c.theoretical_amount, c.currency) },
      { titre: 'Compté', nombre: true, valeur: (c) => formaterMontant(c.counted_amount, c.currency) },
      { titre: 'Écart', valeur: (c) => etiquetteEcart(c.gap, c.currency) }, { titre: 'Observation', valeur: (c) => c.notes ?? '—' },
      { titre: 'Correction', valeur: (c) => (c.cash_corrections ? h('span', {}, etiquette('succes', 'Corrigé'), ' ', h('small', {}, `${c.cash_corrections.reason} (${c.cash_corrections.profiles.full_name})`))
        : corrigeable(c) ? bouton('Corriger le solde', () => corriger(outils, c, operation), 'petit') : '—') },
    ],
  }));
}

export async function afficher(outils, detail) {
  const pages = { mouvements: ['Mouvements de caisse', pageMouvements], clotures: ['Clôtures de caisse', pageClotures],
    ...(estResponsable(outils) && { change: ['Change', pageChange], controles: ['Contrôles', pageControles] }) };
  const [titre, page] = detail === undefined ? ['Caisse', pageCaisses] : Object.hasOwn(pages, detail) ? pages[detail] : ['Caisse', () => message('alerte', 'Cette page n’existe pas ou ne vous est pas accessible.')];
  return h('div', {}, h('div', { class: 'entete-page' }, h('h1', {}, titre)), onglets(outils, detail), await page(outils));
}
