// Cadre de l'application : menu latéral, barre supérieure et zone de page.
// Ordinateur : les deux restent fixes. En dessous de 60rem : le menu devient un tiroir.
import { h } from './dom.js';
import { goutte, icone } from './icones.js';

let ecoutes = null; // écoutes globales du cadre affiché
const LARGE = matchMedia('(min-width: 60rem)');
const initiales = (nom) => nom.trim().split(/\s+/).slice(0, 2).map((mot) => mot[0]).join('').toUpperCase();

/** Un titre de groupe n'aide que dans un long menu : un vendeur n'a que quelques pages. */
function listes(pages, annoncer) {
  const groupes = [];
  for (const page of pages) {
    if (groupes.length === 0 || groupes.at(-1).nom !== page.groupe) groupes.push({ nom: page.groupe, pages: [] });
    groupes.at(-1).pages.push(page);
  }
  const titres = pages.length > 8;
  return groupes.map(({ nom, pages: liens }, i) => [
    titres && nom && h('p', { class: 'groupe', id: `groupe-${i}` }, nom),
    h('ul', { 'aria-labelledby': titres && nom && `groupe-${i}` }, liens.map((p) => {
      if (p.module) return h('li', {}, h('a', { href: `#/${p.chemin}` }, icone(p.icone), h('span', {}, p.titre)));
      // Les modules à venir ne sont annoncés que sur le site de test.
      return annoncer && h('li', {}, h('span', { class: 'a-venir' }, p.titre, h('small', {}, `Phase ${p.phase}`)));
    })),
  ]).flat();
}

const marque = () => h('strong', { class: 'marque' }, goutte(), h('span', {}, 'American Water Manager'));

export function creerCadre({ pages, annoncer, nom, libelle, deconnecter, bandeau, etat, contenu }) {
  const fermer = h('button', { type: 'button', class: 'bouton-icone fermer-menu', 'aria-label': 'Fermer', onclick: () => basculer(false) }, icone('fermer'));
  const menu = h('nav', { id: 'menu', 'aria-label': 'Menu principal' },
    h('div', { class: 'tete-menu' }, marque(), fermer), h('div', { class: 'liens' }, listes(pages, annoncer)));
  const voile = h('div', { class: 'voile', hidden: true, onclick: () => basculer(false) });
  const ouvrir = h('button', { type: 'button', class: 'bouton-icone ouvrir-menu', 'aria-label': 'Menu', 'aria-expanded': 'false', 'aria-controls': 'menu',
    onclick: () => basculer(true) }, icone('menu'));
  const barre = h('header', { class: 'barre' }, ouvrir, marque(), h('span', { class: 'titre-courant', 'aria-hidden': 'true' }),
    h('span', { class: 'utilisateur' }, h('span', { class: 'initiales', 'aria-hidden': 'true', 'data-initiales': initiales(nom) }), h('span', {}, nom, h('small', {}, libelle))),
    h('button', { type: 'button', class: 'bouton quitter', 'aria-label': 'Déconnexion', onclick: deconnecter }, icone('quitter'), h('span', {}, 'Déconnexion')));
  const principal = h('div', { class: 'principal' }, h('div', { class: 'tete' }, bandeau, barre, etat), contenu);

  function basculer(visible, rendreFocus = true) {
    if (visible === menu.classList.contains('visible')) return;
    menu.classList.toggle('visible', visible);
    ouvrir.setAttribute('aria-expanded', String(visible));
    voile.hidden = !visible;
    principal.inert = visible; // tiroir ouvert : la page derrière ne reçoit ni clavier ni toucher
    document.documentElement.classList.toggle('menu-ouvert', visible);
    if (visible) fermer.focus();
    else if (rendreFocus) ouvrir.focus();
  }
  menu.addEventListener('click', (e) => { if (e.target.closest('a')) basculer(false, false); });
  menu.addEventListener('keydown', (e) => { if (e.key === 'Escape') basculer(false); });

  // Un seul cadre à la fois : une nouvelle connexion remplace les écoutes de la précédente.
  ecoutes?.abort();
  ecoutes = new AbortController();
  document.documentElement.classList.remove('menu-ouvert');
  LARGE.addEventListener('change', () => basculer(false, false), { signal: ecoutes.signal });
  addEventListener('scroll', () => barre.classList.toggle('defile', scrollY > 64), { passive: true, signal: ecoutes.signal });

  const passer = h('a', { class: 'passer', href: '#contenu', onclick: (e) => { e.preventDefault(); contenu.focus(); } }, 'Aller au contenu');
  return {
    element: h('div', { class: 'cadre' }, passer, menu, voile, principal),
    /** Rappelle la page dans la barre une fois son titre sorti de l'écran. */
    nommer(titre) {
      barre.querySelector('.titre-courant').setAttribute('data-titre', titre);
      menu.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest' }); // menu plus haut que l'écran
    },
  };
}
