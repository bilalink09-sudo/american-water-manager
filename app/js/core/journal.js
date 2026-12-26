// Journal technique : aide au diagnostic sans exposer de donnée confidentielle.

const CHAMP_SENSIBLE = /pass|mot_?de_?passe|token|jeton|secret|cle|key|authorization|email|telephone|phone/i;
const VALEUR_SENSIBLE = /sb_(?:secret|publishable)_[\w-]+|eyJ[\w-]+\.[\w-]+\.[\w-]*|Bearer\s+\S+|[^\s@"]+@[^\s@"]+\.[a-z]{2,}/gi;

export function masquer(valeur, champ = '') {
  if (CHAMP_SENSIBLE.test(champ)) return '[masqué]';
  if (typeof valeur === 'string') return valeur.replace(VALEUR_SENSIBLE, '[masqué]');
  if (valeur instanceof Error) return { nom: valeur.name, message: masquer(valeur.message) };
  if (Array.isArray(valeur)) return valeur.map((v) => masquer(v));
  if (valeur && typeof valeur === 'object') {
    return Object.fromEntries(Object.entries(valeur).map(([k, v]) => [k, masquer(v, k)]));
  }
  return valeur;
}

export function journaliserErreur(evenement, details) {
  console.error('[awm]', new Date().toISOString(), evenement, masquer(details));
}
