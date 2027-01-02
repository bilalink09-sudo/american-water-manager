// Pages de l'application et rôles autorisés. Ce filtre sert au confort :
// la protection réelle est dans PostgreSQL (voir SECURITY.md).

const TOUS = ['super_admin', 'admin', 'seller'];
const RESPONSABLES = ['super_admin', 'admin'];

// `groupe` et `icone` ne servent qu'à présenter le menu.
export const PAGES = [
  { chemin: 'tableau-de-bord', titre: 'Tableau de bord', icone: 'tableau', roles: TOUS, module: () => import('../modules/tableau-de-bord.js') },
  { chemin: 'ventes', titre: 'Ventes', groupe: 'Vente', icone: 'ventes', roles: TOUS, module: () => import('../modules/ventes.js') },
  { chemin: 'clients', titre: 'Clients et crédits', groupe: 'Vente', icone: 'clients', roles: TOUS, detail: true, module: () => import('../modules/clients.js') },
  { chemin: 'commerciaux', titre: 'Commerciaux et bonus', groupe: 'Vente', icone: 'bonus', roles: TOUS, module: () => import('../modules/commerciaux.js') },
  { chemin: 'stock', titre: 'Stock', groupe: 'Marchandises', icone: 'stock', roles: TOUS, module: () => import('../modules/stock.js') },
  { chemin: 'approvisionnements', titre: 'Approvisionnements', groupe: 'Marchandises', icone: 'livraison', roles: RESPONSABLES, module: () => import('../modules/approvisionnements.js') },
  { chemin: 'fournisseurs', titre: 'Fournisseurs', groupe: 'Marchandises', icone: 'fournisseur', roles: RESPONSABLES, module: () => import('../modules/fournisseurs.js') },
  { chemin: 'produits', titre: 'Produits et prix', groupe: 'Marchandises', icone: 'prix', roles: RESPONSABLES, module: () => import('../modules/produits.js') },
  { chemin: 'caisse', titre: 'Caisse', groupe: 'Argent', icone: 'caisse', roles: TOUS, detail: true, module: () => import('../modules/caisse.js') },
  { chemin: 'depenses', titre: 'Dépenses', groupe: 'Argent', icone: 'depenses', roles: RESPONSABLES, module: () => import('../modules/depenses.js') },
  { chemin: 'rapports', titre: 'Rapports', groupe: 'Argent', icone: 'rapports', roles: RESPONSABLES, module: () => import('../modules/rapports.js') },
  { chemin: 'utilisateurs', titre: 'Utilisateurs', groupe: 'Administration', icone: 'utilisateurs', roles: RESPONSABLES, module: () => import('../modules/utilisateurs.js') },
  { chemin: 'audit', titre: 'Journal d’audit', groupe: 'Administration', icone: 'journal', roles: ['super_admin'], detail: true, module: () => import('../modules/audit.js') },
  { chemin: 'parametres', titre: 'Paramètres', groupe: 'Administration', icone: 'reglages', roles: ['super_admin'], module: () => import('../modules/parametres.js') },
  { chemin: 'mon-compte', titre: 'Mon compte', icone: 'compte', roles: TOUS, module: () => import('../modules/mon-compte.js') },
];

export const pagesAutorisees = (role) => PAGES.filter((p) => p.roles.includes(role));

/** Page demandée si elle existe et est autorisée, sinon null. « #/ » mène à l'accueil ; « #/clients/<id> », à une fiche. */
export function trouverPage(fragment, role) {
  const [chemin, detail, ...reste] = (fragment.replace(/^#\/?/, '') || PAGES[0].chemin).split('/');
  const page = pagesAutorisees(role).find((p) => p.chemin === chemin && p.module);
  if (!page || reste.length > 0 || (detail !== undefined && !page.detail)) return null;
  return { ...page, detail };
}
