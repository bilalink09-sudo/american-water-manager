import { formaterDate, formaterMontant } from '../core/formats.js';
import { bouton, champ, listePaginee, ouvrirFenetre, recapitulatif, zoneFiltree } from '../ui/composants.js';
import { h } from '../ui/dom.js';

const ACTIONS = {
  connexion: 'Connexion',
  'vente.creation': 'Vente', 'vente.annulation': 'Vente annulée',
  'vente.refus': 'Vente hors connexion refusée', 'vente.refus_enregistre': 'Vente refusée puis enregistrée', 'vente.refus_ecarte': 'Vente refusée écartée',
  'remboursement.creation': 'Remboursement', 'remboursement.annulation': 'Remboursement annulé',
  'approvisionnement.creation': 'Approvisionnement', 'approvisionnement.annulation': 'Approvisionnement annulé',
  'stock.ajustement': 'Casse ou perte', 'stock.inventaire': 'Inventaire',
  'depense.creation': 'Dépense', 'depense.annulation': 'Dépense annulée', 'categorie.enregistrement': 'Catégorie de dépense',
  'caisse.ouverture': 'Caisse ouverte', 'caisse.comptage': 'Caisse comptée', 'caisse.comptage_renvoye': 'Comptage renvoyé', 'caisse.cloture': 'Clôture validée',
  'caisse.reouverture': 'Caisse rouverte', 'caisse.transfert': 'Transfert', 'caisse.mouvement_externe': 'Apport ou retrait', 'caisse.controle': 'Contrôle de caisse',
  'caisse.correction': 'Correction de caisse', 'change.creation': 'Change',
  'prix.modification': 'Prix modifié', 'produit.creation': 'Produit créé', 'produit.modification': 'Produit modifié',
  'client.creation': 'Client créé', 'client.modification': 'Client modifié', 'client.commercial': 'Statut de commercial',
  'bonus.remise': 'Bonus remis', 'bonus.annulation': 'Bonus annulé', 'fournisseur.enregistrement': 'Fournisseur',
  'compte.creation': 'Compte créé', 'compte.premier_super_admin': 'Premier super administrateur', 'compte.modification': 'Compte modifié',
  'compte.reinitialisation': 'Mot de passe réinitialisé', 'compte.mot_de_passe_choisi': 'Mot de passe choisi',
  'permission.modification': 'Permission modifiée', 'depot.modification': 'Coordonnées du dépôt',
};
const DOMAINES = [['', 'Tout'], ['connexion', 'Connexions'], ['vente', 'Ventes'], ['remboursement', 'Remboursements'], ['approvisionnement', 'Approvisionnements'], ['stock', 'Corrections de stock'],
  ['depense', 'Dépenses'], ['caisse', 'Caisses et clôtures'], ['change', 'Change'], ['prix', 'Prix'], ['client', 'Clients'], ['bonus', 'Bonus'], ['compte', 'Comptes'], ['permission', 'Permissions'], ['depot', 'Coordonnées du dépôt']];

const nomAction = (code) => ACTIONS[code] ?? code;

/** Détail enregistré, présenté tel quel : « avant › nom : valeur ». */
function lignes(objet, prefixe = '') {
  return Object.entries(objet).flatMap(([cle, valeur]) => {
    const titre = prefixe + cle.replaceAll('_', ' ');
    if (valeur !== null && typeof valeur === 'object') return lignes(valeur, `${titre} › `);
    const montant = typeof valeur === 'string' && /^-?\d+\.\d\d$/.test(valeur) && ['CDF', 'USD'].includes(objet.devise);
    return [[titre, montant ? formaterMontant(valeur, objet.devise) : valeur === true ? 'oui' : valeur === false ? 'non' : valeur ?? '—']];
  });
}

function montrer(a) {
  const fenetre = ouvrirFenetre(nomAction(a.action), recapitulatif([
    ['Date', formaterDate(a.occurred_at)], ['Par', a.profiles?.full_name ?? '—'], ['Code', a.action], a.entity_id && ['Identifiant', a.entity_id],
    ...lignes(a.details).map(([t, v]) => [t, String(v)])]));
  fenetre.element.append(bouton('Fermer', () => fenetre.element.close(), 'large'));
}

/** `utilisateur` : identifiant choisi depuis la page Utilisateurs. */
export async function afficher({ client, lire }, utilisateur) {
  const comptes = await lire(client.from('profiles').select('id, full_name').order('full_name'));
  return h('div', {}, h('div', { class: 'entete-page' }, h('h1', {}, 'Journal d’audit')),
    await zoneFiltree([
      champ({ libelle: 'Du', nom: 'du', type: 'date', required: false }), champ({ libelle: 'Au', nom: 'au', type: 'date', required: false }),
      champ({ libelle: 'Utilisateur', nom: 'utilisateur', required: false, options: [['', 'Tous'], ...comptes.map((c) => [c.id, c.full_name])], valeur: utilisateur }),
      champ({ libelle: 'Type d’opération', nom: 'domaine', required: false, options: DOMAINES }),
    ], (v) => listePaginee({
      titre: 'Opérations', vide: 'Aucune opération.', taille: 50,
      charger: (debut, nombre) => {
        let r = client.from('audit_logs').select('id, occurred_at, action, entity_id, details, profiles(full_name)');
        if (v.du) r = r.gte('occurred_at', `${v.du}T00:00:00+01:00`);
        if (v.au) r = r.lte('occurred_at', `${v.au}T23:59:59.999999+01:00`);
        if (v.utilisateur) r = r.eq('user_id', v.utilisateur);
        if (v.domaine) r = r.like('action', `${v.domaine}%`);
        return lire(r.order('id', { ascending: false }).range(debut, debut + nombre - 1));
      },
      colonnes: [
        { titre: 'Date', valeur: (a) => formaterDate(a.occurred_at) },
        { titre: 'Par', valeur: (a) => a.profiles?.full_name ?? '—' },
        { titre: 'Opération', valeur: (a) => nomAction(a.action) },
        { titre: 'Référence ou motif', valeur: (a) => [a.details.reference, a.details.motif].filter(Boolean).join(' · ') || '—' },
        { titre: 'Détail', valeur: (a) => bouton('Voir', () => montrer(a), 'petit') },
      ],
    })));
}
