import { formaterJour, formaterMontant, jourKinshasa, lireMontant } from '../core/formats.js';
import { additionner } from '../core/montants.js';
import { bouton, champ, confirmer, DEVISES, etiquette, formulaire, listePaginee, message, recapitulatif, tableau, zoneFiltree } from '../ui/composants.js';
import { h } from '../ui/dom.js';
import { chargerCaisses, nomCaisse } from './commun-caisse.js';

async function modifierCategorie(outils, categories, categorie) {
  const id = categorie?.id ?? crypto.randomUUID();
  const fait = await confirmer({
    titre: categorie ? 'Modifier la catégorie' : 'Nouvelle catégorie',
    champs: [champ({ libelle: 'Nom', nom: 'nom', minlength: 2, valeur: categorie?.name }),
      categorie && champ({ libelle: 'État', nom: 'actif', options: [['oui', 'Active'], ['non', 'Désactivée']], valeur: categorie.active ? 'oui' : 'non' })],
    bouton: 'Enregistrer',
    envoyer: (v) => {
      const nom = v.nom.trim();
      if (nom.length < 2) throw new Error('Indiquez le nom de la catégorie.');
      if (categories.some((c) => c.id !== id && c.name.toLowerCase() === nom.toLowerCase())) throw new Error('Cette catégorie existe déjà.');
      return outils.appeler('enregistrer_categorie_depense', { p_id: id, p_name: nom, p_active: v.actif !== 'non' });
    },
  });
  if (fait) await outils.recharger('Catégorie enregistrée.');
}

function nouvelleDepense(outils, categories, caisses) {
  const actives = categories.filter((c) => c.active);
  if (actives.length === 0) return message('alerte', 'Créez d’abord une catégorie de dépense, en bas de cette page.');
  const enregistrer = outils.operation('enregistrer_depense');
  return h('section', { class: 'carte' }, h('h2', {}, 'Enregistrer une dépense'),
    formulaire({
      champs: h('div', { class: 'colonnes' },
        champ({ libelle: 'Libellé', nom: 'libelle', minlength: 2 }),
        champ({ libelle: 'Catégorie', nom: 'categorie', options: actives.map((c) => [c.id, c.name]) }),
        champ({ libelle: 'Payée depuis', nom: 'caisse', options: caisses.map((c) => [c.id, nomCaisse(c)]), aide: 'La caisse détermine la devise.' }),
        champ({ libelle: 'Montant', nom: 'montant', inputmode: 'decimal' }),
        champ({ libelle: 'Date de la dépense', nom: 'date', type: 'date', valeur: jourKinshasa(), max: jourKinshasa() }),
        champ({ libelle: 'Observation', nom: 'note', facultatif: true })),
      bouton: 'Vérifier la dépense',
      envoyer: async (v) => {
        const caisse = caisses.find((c) => c.id === v.caisse);
        const libelle = v.libelle.trim();
        if (libelle.length < 2) throw new Error('Indiquez le libellé de la dépense.');
        const montant = lireMontant(v.montant, caisse.currency);
        let resultat;
        const fait = await confirmer({
          titre: 'Confirmer la dépense',
          contenu: recapitulatif([['Libellé', libelle], ['Catégorie', actives.find((c) => c.id === v.categorie).name], ['Date', formaterJour(v.date)],
            ['Montant', formaterMontant(montant, caisse.currency)], ['Payée depuis', nomCaisse(caisse)]]),
          bouton: 'Enregistrer la dépense',
          envoyer: async () => { resultat = await enregistrer({ p_account_id: caisse.id, p_category_id: v.categorie, p_label: libelle, p_currency: caisse.currency,
            p_amount: montant, p_expense_date: v.date, p_notes: v.note || null }); },
        });
        if (fait) await outils.recharger(`Dépense ${resultat.reference} enregistrée.`);
      },
    }));
}

async function annuler(outils, d, caisses) {
  const operation = outils.operation('annuler_depense');
  const fait = await confirmer({
    titre: `Annuler la dépense ${d.reference} ?`,
    contenu: h('p', {}, h('strong', {}, formaterMontant(d.amount, d.currency)), ' reviendra dans la caisse choisie.'),
    champs: [champ({ libelle: 'Motif', nom: 'motif', minlength: 3 }),
      champ({ libelle: 'Caisse qui reçoit l’argent', nom: 'caisse', options: caisses.filter((c) => c.currency === d.currency).map((c) => [c.id, nomCaisse(c)]) })],
    bouton: 'Annuler la dépense',
    envoyer: (v) => operation({ p_expense_id: d.id, p_reason: v.motif, p_account_id: v.caisse }),
  });
  if (fait) await outils.recharger(`Dépense ${d.reference} annulée.`);
}

function historique(outils, categories, caisses) {
  const { client, lire, appeler } = outils;
  const jour = jourKinshasa();
  return zoneFiltree([
    champ({ libelle: 'Du', nom: 'du', type: 'date', required: false, valeur: `${jour.slice(0, 8)}01` }),
    champ({ libelle: 'Au', nom: 'au', type: 'date', required: false, valeur: jour }),
    champ({ libelle: 'Devise', nom: 'filtreDevise', required: false, options: [['', 'Toutes'], ...DEVISES] }),
    champ({ libelle: 'Catégorie', nom: 'filtreCategorie', required: false, options: [['', 'Toutes'], ...categories.map((c) => [c.id, c.name])] }),
  ], async (v) => {
    const [totaux, liste] = await Promise.all([
      appeler('resumer_depenses', { p_du: v.du || null, p_au: v.au || null, p_currency: v.filtreDevise || null, p_category_id: v.filtreCategorie || null }),
      listePaginee({
        titre: 'Historique', vide: 'Aucune dépense sur cette période.',
        charger: (debut, nombre) => {
          let r = client.from('expenses').select('id, reference, label, currency, amount::text, expense_date, notes, cancelled_at, cancel_reason, expense_categories(name), profiles!created_by(full_name)');
          if (v.du) r = r.gte('expense_date', v.du);
          if (v.au) r = r.lte('expense_date', v.au);
          if (v.filtreDevise) r = r.eq('currency', v.filtreDevise);
          if (v.filtreCategorie) r = r.eq('category_id', v.filtreCategorie);
          return lire(r.order('expense_date', { ascending: false }).order('created_at', { ascending: false }).order('id').range(debut, debut + nombre - 1));
        },
        colonnes: [
          { titre: 'Référence', valeur: (d) => d.reference }, { titre: 'Date', valeur: (d) => formaterJour(d.expense_date) },
          { titre: 'Libellé', valeur: (d) => h('span', {}, d.label, d.notes && ' ', d.notes && h('small', {}, d.notes)) },
          { titre: 'Catégorie', valeur: (d) => d.expense_categories.name }, { titre: 'Par', valeur: (d) => d.profiles.full_name },
          { titre: 'Montant', nombre: true, valeur: (d) => formaterMontant(d.amount, d.currency) },
          { titre: 'État', valeur: (d) => (d.cancelled_at ? h('span', {}, etiquette('erreur', 'Annulée'), ' ', h('small', {}, d.cancel_reason)) : bouton('Annuler', () => annuler(outils, d, caisses), 'petit')) },
        ],
      }),
    ]);
    const parDevise = DEVISES.map(([d]) => [d, totaux.filter((t) => t.devise === d)]).filter(([, lignes]) => lignes.length > 0);
    return h('div', {}, tableau({
      titre: 'Total par catégorie', vide: 'Aucune dépense sur cette période.', lignes: totaux,
      colonnes: [{ titre: 'Catégorie', valeur: (t) => t.categorie }, { titre: 'Dépenses', nombre: true, valeur: (t) => String(t.nombre) },
        { titre: 'Montant', nombre: true, valeur: (t) => formaterMontant(t.montant, t.devise) }],
      pied: parDevise.map(([d, lignes]) => h('p', { class: 'valeur' }, `Total : ${formaterMontant(additionner(lignes.map((l) => l.montant)), d)}`)),
    }), liste);
  });
}

export async function afficher(outils) {
  const { client, lire } = outils;
  const [categories, caisses] = await Promise.all([lire(client.from('expense_categories').select('id, name, active').order('name')), chargerCaisses(outils)]);
  return h('div', {}, h('div', { class: 'entete-page' }, h('h1', {}, 'Dépenses')), nouvelleDepense(outils, categories, caisses),
    await historique(outils, categories, caisses),
    tableau({
      titre: 'Catégories', vide: 'Aucune catégorie.', lignes: categories,
      colonnes: [{ titre: 'Nom', valeur: (c) => c.name }, { titre: 'État', valeur: (c) => (c.active ? etiquette('succes', 'Active') : etiquette('neutre', 'Désactivée')) },
        { titre: 'Action', valeur: (c) => bouton('Modifier', () => modifierCategorie(outils, categories, c), 'petit') }],
      pied: bouton('Nouvelle catégorie', () => modifierCategorie(outils, categories)),
    }));
}
