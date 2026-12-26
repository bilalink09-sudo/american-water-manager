/**
 * Crée un élément. Le texte passe toujours par des nœuds texte : une donnée
 * saisie par un utilisateur ne peut donc pas devenir du HTML.
 */
export function h(balise, attributs = {}, ...enfants) {
  const element = document.createElement(balise);
  for (const [nom, valeur] of Object.entries(attributs)) {
    if (valeur === undefined || valeur === null || valeur === false) continue;
    if (nom.startsWith('on')) element.addEventListener(nom.slice(2), valeur);
    else element.setAttribute(nom, valeur === true ? '' : valeur);
  }
  element.append(...enfants.flat().filter((e) => e !== null && e !== undefined && e !== false));
  return element;
}
