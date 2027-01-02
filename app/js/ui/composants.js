import { h } from './dom.js';

/** niveau : info | succes | alerte | erreur */
export const message = (niveau, ...contenu) => h('div', { class: `message ${niveau}`, role: niveau === 'erreur' ? 'alert' : 'status' }, ...contenu);

export const etiquette = (niveau, texte) => h('span', { class: `etiquette ${niveau}` }, texte);

export const chargement = (texte = 'Chargement…') => h('p', { class: 'chargement', role: 'status' }, texte);

/** `options` ([valeur, texte]) crée une liste ; `facultatif` lève l'obligation. */
export function champ({ libelle, nom, aide, options, facultatif, valeur, ...attributs }) {
  const id = `champ-${nom}`;
  const communs = { id, name: nom, required: !facultatif, 'aria-describedby': aide && `${id}-aide`, ...attributs };
  return h('div', { class: 'champ' },
    h('label', { for: id }, libelle, facultatif && h('small', {}, ' (facultatif)')),
    options
      ? h('select', communs, options.map(([v, texte]) => h('option', { value: v, selected: v === valeur }, texte)))
      : h('input', { type: 'text', autocomplete: 'off', ...communs, value: valeur }),
    aide && h('small', { id: `${id}-aide` }, aide));
}

export const quantite = (options) => champ({ inputmode: 'numeric', ...options });

/** Quantité avec de grands boutons − et +, utilisables au doigt. */
export function compteur(options) {
  const element = quantite({ facultatif: true, placeholder: '0', maxlength: 6, ...options });
  const saisie = element.querySelector('input');
  const pas = (delta, texte, nom) => h('button', { type: 'button', class: 'bouton pas', 'aria-label': `${nom} : ${options.libelle}`, onclick: () => {
    const actuel = /^\d*$/.test(saisie.value.trim()) ? Number(saisie.value) : 0;
    saisie.value = Math.max(0, actuel + delta) || '';
    saisie.dispatchEvent(new Event('input', { bubbles: true }));
  } }, texte);
  element.querySelector('label small')?.remove();
  const cadre = h('div', { class: 'compteur' });
  saisie.replaceWith(cadre);
  cadre.append(pas(-1, '−', 'Moins'), saisie, pas(1, '+', 'Plus'));
  return element;
}

export const DEVISES = [['CDF', 'FC'], ['USD', 'USD']];

export const bouton = (texte, onclick, classe = '') => h('button', { type: 'button', class: `bouton ${classe}`, onclick }, texte);

/**
 * Formulaire : bloque les envois répétés et affiche les refus.
 * `envoyer` reçoit les valeurs ; le message de l'erreur levée est affiché.
 */
export function formulaire({ champs, bouton, envoyer, enCours = 'Veuillez patienter…' }) {
  const retour = h('div', { class: 'retour' });
  const valider = h('button', { type: 'submit', class: 'bouton principal' }, bouton);
  const element = h('form', {
    onsubmit: async (evenement) => {
      evenement.preventDefault();
      if (valider.disabled) return;
      retour.replaceChildren();
      valider.disabled = true;
      valider.textContent = enCours;
      try {
        const succes = await envoyer(Object.fromEntries(new FormData(element)));
        if (succes) {
          element.reset();
          retour.replaceChildren(message('succes', succes));
        }
      } catch (erreur) {
        retour.replaceChildren(message('erreur', erreur.message));
      } finally {
        valider.disabled = false;
        valider.textContent = bouton;
      }
    },
  }, champs, retour, valider);
  return element;
}

export const indicateur = ({ titre, valeurs, aide }) => h('section', { class: 'carte indicateur' },
  h('h2', {}, titre),
  valeurs.map((v) => h('p', { class: 'valeur' }, v)),
  aide && h('p', { class: 'aide' }, aide));

/** Tableau lisible sur téléphone : chaque ligne y devient une fiche. */
export function tableau({ titre, colonnes, lignes, vide, pied }) {
  return h('section', { class: 'carte' },
    h('h2', {}, titre),
    lignes.length === 0 ? h('p', { class: 'aide vide' }, vide) : h('table', { class: colonnes.length > 6 && 'large' },
      h('thead', {}, h('tr', {}, colonnes.map((c) => h('th', { scope: 'col', class: c.nombre && 'nombre' }, c.titre)))),
      h('tbody', {}, lignes.map((ligne) => h('tr', { class: ligne.cancelled_at && 'annulee' },
        colonnes.map((c) => h('td', { 'data-titre': c.titre, class: c.nombre && 'nombre' }, c.valeur(ligne)))))),
    ),
    pied);
}

/** Fenêtre libre. `fermee` se réalise à sa fermeture. */
export function ouvrirFenetre(titre, ...contenu) {
  let fermer;
  const fermee = new Promise((ok) => { fermer = ok; });
  const element = h('dialog', { 'aria-label': titre, onclose: () => { element.remove(); fermer(); } }, h('h2', {}, titre), contenu);
  document.body.append(element);
  element.showModal();
  return { element, fermee };
}

/**
 * Fenêtre de confirmation. `champs` ajoute une saisie (motif, caisse…) ;
 * `envoyer` exécute l'opération, et la fenêtre reste ouverte en cas de refus.
 * Renvoie true si l'opération a été faite.
 */
export function confirmer({ titre, contenu, champs = [], bouton: texte, envoyer }) {
  return new Promise((resoudre) => {
    let fait = false;
    const fenetre = h('dialog', { 'aria-label': titre, onclose: () => { fenetre.remove(); resoudre(fait); } },
      h('h2', {}, titre), contenu,
      formulaire({ champs, bouton: texte, envoyer: async (valeurs) => { await envoyer(valeurs); fait = true; fenetre.close(); } }),
      bouton('Annuler', () => fenetre.close(), 'large'));
    document.body.append(fenetre);
    fenetre.showModal();
  });
}

/** Récapitulatif « libellé : valeur » avant validation. */
export const recapitulatif = (lignes) => h('dl', {}, lignes.filter(Boolean).map(([titre, valeur]) => h('div', {}, h('dt', {}, titre), h('dd', {}, valeur))));

/**
 * Filtres au-dessus d'un résultat redessiné à chaque changement.
 * `dessiner(valeurs)` renvoie l'élément ; une réponse tardive est ignorée.
 */
export async function zoneFiltree(champs, dessiner) {
  const zone = h('div', {});
  let numero = 0;
  const actualiser = async () => {
    const mien = numero += 1;
    let resultat;
    try { resultat = await dessiner(Object.fromEntries(new FormData(element))); } catch (erreur) { resultat = message('erreur', erreur.message); }
    if (mien === numero) zone.replaceChildren(resultat);
  };
  const element = h('form', { class: 'colonnes filtres', onchange: actualiser, onsubmit: (e) => e.preventDefault() }, champs);
  await actualiser();
  return h('div', {}, element, zone);
}

/** Liste chargée par tranches. `charger(debut, nombre)` renvoie les lignes. */
export async function listePaginee({ charger, taille = 30, ...options }) {
  const lignes = await charger(0, taille + 1);
  const zone = h('div', {});
  const dessiner = () => {
    const reste = lignes.length > taille * page;
    zone.replaceChildren(tableau({ ...options, lignes: lignes.slice(0, taille * page) }),
      ...(reste ? [bouton('Afficher plus', async (e) => {
        e.target.disabled = true;
        try {
          lignes.push(...await charger(lignes.length, taille));
          page += 1;
          dessiner();
        } catch (erreur) {
          zone.append(message('erreur', erreur.message));
          e.target.disabled = false;
        }
      }, 'suite')] : []));
  };
  let page = 1;
  dessiner();
  return zone;
}
