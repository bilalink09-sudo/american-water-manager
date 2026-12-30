// Périodes prêtes à l'emploi. Les jours sont des textes « 2026-12-31 » sans fuseau.

export const PERIODES = [['jour', 'Aujourd’hui'], ['hier', 'Hier'], ['cette-semaine', 'Cette semaine'], ['semaine-derniere', 'Semaine dernière'], ['semaine', '7 derniers jours'],
  ['mois', 'Ce mois'], ['mois-dernier', 'Mois dernier'], ['annee', 'Cette année'], ['libre', 'Dates au choix']];

export function decalerJour(jour, decalage) {
  const date = new Date(`${jour}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + decalage);
  return date.toISOString().slice(0, 10);
}

/** [premier jour, dernier jour], bornes comprises. */
export function periode(nom, jour) {
  const premierDuMois = `${jour.slice(0, 8)}01`;
  const lundi = decalerJour(jour, -((new Date(`${jour}T00:00:00Z`).getUTCDay() + 6) % 7));
  switch (nom) {
    case 'jour': return [jour, jour];
    case 'hier': return [decalerJour(jour, -1), decalerJour(jour, -1)];
    case 'cette-semaine': return [lundi, jour];
    case 'semaine-derniere': return [decalerJour(lundi, -7), decalerJour(lundi, -1)];
    case 'semaine': return [decalerJour(jour, -6), jour];
    case 'mois': return [premierDuMois, jour];
    case 'mois-dernier': { const fin = decalerJour(premierDuMois, -1); return [`${fin.slice(0, 8)}01`, fin]; }
    case 'annee': return [`${jour.slice(0, 4)}-01-01`, jour];
    default: throw new RangeError(`Période inconnue : ${nom}`);
  }
}
