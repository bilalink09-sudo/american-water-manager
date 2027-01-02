// Choix d'une période, avec un résultat redessiné à chaque changement.
import { formaterDate, formaterJour, jourKinshasa } from '../core/formats.js';
import { periode, PERIODES } from '../core/periodes.js';
import { champ, message } from '../ui/composants.js';
import { h } from '../ui/dom.js';

/** `dessiner(du, au)` renvoie l'élément à montrer ; une réponse tardive est ignorée. */
export async function zonePeriode(initiale, dessiner) {
  const jour = jourKinshasa();
  const [premier, dernier] = periode(initiale, jour);
  const zone = h('div', {});
  let numero = 0;
  const choix = champ({ libelle: 'Période', nom: 'periode', options: PERIODES, valeur: initiale });
  const du = champ({ libelle: 'Du', nom: 'du', type: 'date', valeur: premier, max: jour });
  const au = champ({ libelle: 'Au', nom: 'au', type: 'date', valeur: dernier, max: jour });
  const [select, debut, fin] = [choix.querySelector('select'), du.querySelector('input'), au.querySelector('input')];
  const charger = async () => {
    const mien = numero += 1;
    let resultat;
    try {
      if (!debut.value || !fin.value) throw new Error('Indiquez les deux dates de la période.');
      if (debut.value > fin.value) throw new Error('La date de début est après la date de fin.');
      resultat = h('div', {}, h('p', { class: 'aide' }, `Du ${formaterJour(debut.value)} au ${formaterJour(fin.value)} inclus. Calculé le ${formaterDate(new Date().toISOString())}.`),
        await dessiner(debut.value, fin.value));
    } catch (erreur) { resultat = message('erreur', erreur.message); }
    if (mien === numero) zone.replaceChildren(resultat);
  };
  select.addEventListener('change', () => {
    if (select.value === 'libre') { debut.focus(); return; }
    [debut.value, fin.value] = periode(select.value, jour);
    charger();
  });
  for (const saisie of [debut, fin]) saisie.addEventListener('change', () => { select.value = 'libre'; charger(); });
  await charger();
  return h('div', {}, h('div', { class: 'colonnes filtres' }, choix, du, au), zone);
}
