import { h } from './dom.js';

/** niveau : info | succes | alerte | erreur */
export const message = (niveau, ...contenu) => h('div', { class: `message ${niveau}`, role: niveau === 'erreur' ? 'alert' : 'status' }, ...contenu);

export const etiquette = (niveau, texte) => h('span', { class: `etiquette ${niveau}` }, texte);

export const chargement = (texte = 'Chargement…') => h('p', { class: 'chargement', role: 'status' }, texte);

export function champ({ libelle, nom, aide, ...attributs }) {
  const id = `champ-${nom}`;
  return h('div', { class: 'champ' },
    h('label', { for: id }, libelle),
    h('input', { id, name: nom, required: true, 'aria-describedby': aide && `${id}-aide`, ...attributs }),
    aide && h('small', { id: `${id}-aide` }, aide));
}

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
export function tableau({ titre, colonnes, lignes, vide }) {
  return h('section', { class: 'carte' },
    h('h2', {}, titre),
    lignes.length === 0 ? h('p', { class: 'aide' }, vide) : h('table', {},
      h('thead', {}, h('tr', {}, colonnes.map((c) => h('th', { scope: 'col', class: c.nombre && 'nombre' }, c.titre)))),
      h('tbody', {}, lignes.map((ligne) => h('tr', {},
        colonnes.map((c) => h('td', { 'data-titre': c.titre, class: c.nombre && 'nombre' }, c.valeur(ligne))))))));
}
