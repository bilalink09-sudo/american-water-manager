import { chargerConfig, ErreurConfiguration } from './core/config.js';
import { journaliserErreur } from './core/journal.js';
import { pagesAutorisees, trouverPage } from './core/navigation.js';
import { creerSession } from './core/session.js';
import { appeler, creerClient, creerOperation, ErreurApi, gererComptes, lire } from './core/supabase.js';
import { pageConnexion, pageNouveauMotDePasse } from './modules/connexion.js';
import { chargement, message } from './ui/composants.js';
import { h } from './ui/dom.js';

const racine = document.querySelector('#application');
let config, client, session;
let contenu = null; // zone de page, présente seulement une fois connecté
let avis = null; // confirmation à montrer au prochain affichage de la page
let affichage = 0; // numéro du dernier affichage demandé, pour ignorer les réponses tardives

const bandeauTest = () => config?.environnement === 'test'
  && h('p', { class: 'bandeau-test' }, 'Environnement de test : aucune donnée réelle.');

function ecranErreur(erreur) {
  contenu = null;
  racine.replaceChildren(h('main', { class: 'connexion' }, h('div', { class: 'carte' },
    h('h1', {}, 'American Water Manager'),
    message('erreur', erreur instanceof ErreurConfiguration || erreur instanceof ErreurApi
      ? erreur.message : 'L’application n’a pas pu démarrer.'),
    h('button', { type: 'button', class: 'bouton', onclick: () => location.reload() }, 'Réessayer'))));
}

function ecranConnexion(texte) {
  contenu = null;
  affichage += 1;
  racine.replaceChildren(...[bandeauTest(), pageConnexion({ session, avis: texte, surSucces: ecranPrincipal })].filter(Boolean));
  racine.querySelector('input').focus();
}

/** Outils transmis à chaque page. */
const outils = {
  get session() { return session; },
  get client() { return client; },
  appeler: (fonction, args) => appeler(client, fonction, args),
  lire,
  operation: (fonction) => creerOperation(client, fonction),
  gererComptes: (demande) => gererComptes(client, demande),
  /** Recharge la page courante, avec une confirmation facultative. */
  recharger: (texte) => { avis = texte ?? null; return afficherPage(); },
};

function ecranPrincipal() {
  if (session.compte.mot_de_passe_provisoire) {
    contenu = null;
    affichage += 1;
    racine.replaceChildren(...[bandeauTest(), pageNouveauMotDePasse({ session, surSucces: ecranPrincipal,
      quitter: async () => { await session.quitter(); ecranConnexion(); } })].filter(Boolean));
    racine.querySelector('input').focus();
    return;
  }
  const { nom, role, role_libelle: libelle } = session.compte;
  const menu = h('nav', { id: 'menu', 'aria-label': 'Menu principal' },
    h('ul', {}, pagesAutorisees(role).map((p) => {
      if (p.module) return h('li', {}, h('a', { href: `#/${p.chemin}` }, p.titre));
      // Les modules à venir ne sont annoncés que sur le site de test.
      return config.environnement === 'test' && h('li', {}, h('span', { class: 'a-venir' }, p.titre, h('small', {}, `Phase ${p.phase}`)));
    })));
  const ouvrir = h('button', { type: 'button', class: 'bouton ouvrir-menu', 'aria-expanded': 'false', 'aria-controls': 'menu',
    onclick: () => basculerMenu(ouvrir.getAttribute('aria-expanded') !== 'true') }, 'Menu');
  const basculerMenu = (visible) => {
    ouvrir.setAttribute('aria-expanded', String(visible));
    menu.classList.toggle('visible', visible);
  };
  menu.addEventListener('click', (e) => { if (e.target.closest('a')) basculerMenu(false); });

  contenu = h('main', { id: 'contenu', tabindex: '-1' });
  racine.replaceChildren(...[
    bandeauTest(),
    h('header', { class: 'barre' },
      ouvrir,
      h('strong', { class: 'marque' }, 'American Water Manager'),
      h('span', { class: 'utilisateur' }, nom, h('small', {}, libelle)),
      h('button', { type: 'button', class: 'bouton', onclick: () => session.quitter() }, 'Déconnexion')),
    h('div', { class: 'corps' }, menu, contenu),
  ].filter(Boolean));
  afficherPage();
}

/** Compte désactivé, réinitialisé ou de rôle modifié depuis la connexion : affiche l'écran adapté. */
function compteChange({ compte, erreur }, ancienRole) {
  if (erreur?.code === 'compte_inactif') return true; // la fermeture de session affiche déjà le motif
  if (erreur) return false; // coupure réseau : la page affichera sa propre erreur
  if (!compte) ecranConnexion();
  else if (compte.mot_de_passe_provisoire || compte.role !== ancienRole) ecranPrincipal();
  else return false;
  return true;
}

async function afficherPage() {
  if (!contenu) return;
  const numero = affichage += 1;
  const zone = contenu;
  const page = trouverPage(location.hash, session.compte.role);
  for (const lien of racine.querySelectorAll('nav a')) {
    if (page && lien.hash === `#/${page.chemin}`) lien.setAttribute('aria-current', 'page');
    else lien.removeAttribute('aria-current');
  }
  document.title = `${page?.titre ?? 'Page introuvable'} — American Water Manager`;
  if (!page) {
    zone.replaceChildren(message('alerte', 'Cette page n’existe pas ou ne vous est pas accessible. '), h('p', {}, h('a', { href: '#/' }, 'Retour au tableau de bord')));
    return;
  }
  zone.replaceChildren(chargement());
  // Relit le compte à chaque page : avec la RLS, un compte bloqué obtiendrait
  // des listes vides et trompeuses plutôt qu'une erreur.
  const ancien = session.compte.role;
  const verification = session.charger().then((compte) => ({ compte }), (erreur) => ({ erreur }));
  try {
    const vue = await page.module().then((module) => module.afficher(outils, page.detail)).finally(() => verification);
    if (numero !== affichage || compteChange(await verification, ancien)) return;
    zone.replaceChildren(...[avis && message('succes', avis), vue].filter(Boolean));
    avis = null;
    zone.focus({ preventScroll: true });
    scrollTo(0, 0);
  } catch (erreur) {
    if (numero !== affichage) return;
    if (compteChange(await verification, ancien)) return;
    if (erreur.code === 'session_expiree') {
      await session.quitter();
      return;
    }
    if (!(erreur instanceof ErreurApi)) journaliserErreur(`page.${page.chemin}`, erreur);
    zone.replaceChildren(
      message('erreur', erreur instanceof ErreurApi ? erreur.message : 'Cette page n’a pas pu s’afficher.'),
      h('button', { type: 'button', class: 'bouton', onclick: afficherPage }, 'Réessayer'));
  }
}

try {
  config = await chargerConfig();
  client = creerClient(config);
  session = creerSession(client);
  session.surFermeture((motif) => { if (contenu) ecranConnexion(motif); });
  addEventListener('hashchange', afficherPage);
  if (await session.charger()) ecranPrincipal();
  else ecranConnexion();
} catch (erreur) {
  if (erreur.code === 'compte_inactif') ecranConnexion(erreur.message);
  else {
    if (!(erreur instanceof ErreurApi)) journaliserErreur('demarrage', erreur);
    ecranErreur(erreur);
  }
}
