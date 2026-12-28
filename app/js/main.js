import { chargerConfig, ErreurConfiguration } from './core/config.js';
import { journaliserErreur } from './core/journal.js';
import { pagesAutorisees, trouverPage } from './core/navigation.js';
import { creerSession } from './core/session.js';
import { appeler, cleSession, creerClient, creerOperation, donneesGardees, ErreurApi, gererComptes, lire } from './core/supabase.js';
import { pageConnexion, pageNouveauMotDePasse } from './modules/connexion.js';
import { creerFile } from './offline/file.js';
import { installerApplication } from './offline/installation.js';
import { reseau } from './offline/reseau.js';
import { choisirBase } from './offline/stockage.js';
import { formaterDate } from './core/formats.js';
import { bouton, chargement, confirmer, message } from './ui/composants.js';
import { h } from './ui/dom.js';

const racine = document.querySelector('#application');
let config, client, session, file;
let contenu = null; // zone de page, présente seulement une fois connecté
let avis = null; // confirmation à montrer au prochain affichage de la page
let pageAncienne = false; // la page montre des données gardées sur l'appareil
let copie = { minuterie: null, date: 0 };
const etatSynchro = h('div', { class: 'synchro', role: 'status' });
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
  rappelerVentes();
}

/** Un appareil partagé peut contenir les ventes d'une autre personne : seule celle-ci peut les envoyer. */
async function rappelerVentes() {
  const personnes = await file?.parPersonne().catch(() => []) ?? [];
  if (personnes.length === 0 || contenu) return;
  racine.querySelector('.connexion')?.prepend(message('alerte', 'Ventes en attente sur cet appareil : ',
    personnes.map(([nom, n]) => `${nom} (${n})`).join(', '), '. Elles partiront quand cette personne se reconnectera ici. N’effacez pas les données du navigateur.'));
}

async function montrerSynchro() {
  const { attente, refusees, envoi } = await file.resumer().catch(() => ({ attente: 0, refusees: 0 }));
  const ventes = (n) => `${n} vente${n > 1 ? 's' : ''}`;
  const detail = [attente > 0 && (envoi ? `Envoi de ${ventes(attente)}…` : `${ventes(attente)} en attente d’envoi.`),
    refusees > 0 && `${ventes(refusees)} refusée${refusees > 1 ? 's' : ''} à résoudre.`].filter(Boolean).join(' ');
  const parties = [];
  if (reseau.horsLigne) {
    parties.push(h('strong', {}, 'Hors connexion.'), ` ${donneesGardees.date ? `Données du ${formaterDate(donneesGardees.date)}. ` : ''}`);
    if (!detail) parties.push('Vente au comptant seulement.');
  } else if (pageAncienne) parties.push('Connexion rétablie. ', bouton('Actualiser la page', () => afficherPage(), 'petit'), ' ');
  if (detail) parties.push(detail, ' ', h('a', { href: '#/ventes' }, 'Voir'));
  etatSynchro.hidden = parties.length === 0;
  etatSynchro.classList.toggle('coupe', reseau.horsLigne);
  etatSynchro.replaceChildren(...parties);
}

/** Copie d'avance ce qu'il faut pour vendre sans réseau : au plus une fois par minute, et après chaque opération. */
function preparerCopie(immediat) {
  if (!immediat && Date.now() - copie.date < 60_000) return;
  clearTimeout(copie.minuterie);
  copie.minuterie = setTimeout(async () => {
    if (!contenu || reseau.horsLigne) return;
    copie.date = Date.now();
    await import('./modules/ventes.js').then((m) => m.preparerHorsConnexion(outils)).catch(() => {});
  }, 800);
}

async function deconnecter() {
  const { attente, refusees } = await file.resumer().catch(() => ({ attente: 0, refusees: 0 }));
  if (attente + refusees === 0) return session.quitter();
  return confirmer({
    titre: 'Se déconnecter ?',
    contenu: h('p', {}, `${attente + refusees} vente(s) de cet appareil ne sont pas encore enregistrées. Elles y resteront et partiront quand vous vous reconnecterez ici.`),
    bouton: 'Me déconnecter',
    envoyer: () => session.quitter(),
  });
}

/** Outils transmis à chaque page. */
const outils = {
  get session() { return session; },
  get client() { return client; },
  get file() { return file; },
  reseau,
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
      h('button', { type: 'button', class: 'bouton', onclick: deconnecter }, 'Déconnexion')),
    etatSynchro,
    h('div', { class: 'corps' }, menu, contenu),
  ].filter(Boolean));
  afficherPage();
  file.synchroniser();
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
  donneesGardees.recommencer();
  const operationFaite = Boolean(avis);
  // Relit le compte à chaque page : avec la RLS, un compte bloqué obtiendrait
  // des listes vides et trompeuses plutôt qu'une erreur.
  const ancien = session.compte.role;
  const verification = session.charger().then((compte) => ({ compte }), (erreur) => ({ erreur }));
  try {
    const vue = await page.module().then((module) => module.afficher(outils, page.detail)).finally(() => verification);
    if (numero !== affichage || compteChange(await verification, ancien)) return;
    zone.replaceChildren(...[avis && message('succes', avis), vue].filter(Boolean));
    avis = null;
    pageAncienne = donneesGardees.date !== null;
    montrerSynchro();
    if (!pageAncienne) preparerCopie(operationFaite);
    zone.focus({ preventScroll: true });
    scrollTo(0, 0);
  } catch (erreur) {
    if (numero !== affichage) return;
    montrerSynchro();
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
  choisirBase(config.supabaseUrl);
  reseau.demarrer(config.supabaseUrl);
  client = creerClient(config);
  session = creerSession(client, cleSession(config));
  file = creerFile({ appeler: outils.appeler, utilisateur: () => session.compte?.id ?? null });
  file.surChangement(() => { if (contenu) montrerSynchro(); });
  reseau.surChangement(() => { if (contenu) montrerSynchro(); });
  await file.demarrer();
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
installerApplication();
