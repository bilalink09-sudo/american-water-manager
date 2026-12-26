import { chargerConfig, ErreurConfiguration } from './core/config.js';
import { journaliserErreur } from './core/journal.js';
import { pagesAutorisees, trouverPage } from './core/navigation.js';
import { creerSession } from './core/session.js';
import { appeler, creerClient, ErreurApi } from './core/supabase.js';
import { pageConnexion } from './modules/connexion.js';
import { chargement, message } from './ui/composants.js';
import { h } from './ui/dom.js';

const racine = document.querySelector('#application');
let config, client, session;
let contenu = null; // zone de page, présente seulement une fois connecté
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

function ecranConnexion(avis) {
  contenu = null;
  affichage += 1;
  racine.replaceChildren(...[bandeauTest(), pageConnexion({ session, avis, surSucces: ecranPrincipal })].filter(Boolean));
  racine.querySelector('input').focus();
}

function ecranPrincipal() {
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
  try {
    const module = await page.module();
    const vue = await module.afficher({ session, appeler: (fonction, args) => appeler(client, fonction, args) });
    if (numero !== affichage) return;
    zone.replaceChildren(vue);
    zone.focus({ preventScroll: true });
    scrollTo(0, 0);
  } catch (erreur) {
    if (numero !== affichage) return;
    if (erreur.code === 'session_expiree') {
      await session.quitter();
      return;
    }
    if (erreur.code === 'acces_refuse') {
      // Rôle modifié ou compte désactivé depuis la connexion : relire le compte.
      try {
        const ancien = session.compte?.role;
        if ((await session.charger())?.role !== ancien) { ecranPrincipal(); return; }
      } catch (e) {
        if (e.code === 'compte_inactif') { setTimeout(() => ecranConnexion(e.message), 0); return; }
      }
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
  session.surFermeture(() => { if (contenu) ecranConnexion(); });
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
