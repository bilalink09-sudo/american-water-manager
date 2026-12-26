// Mise en forme pour l'affichage. Aucun calcul financier ici : les montants
// arrivent du serveur sous forme de texte et ne sont jamais convertis en nombre.

const ESPACE = '\u00a0';
const DEVISES = { CDF: { symbole: 'FC', decimales: 0 }, USD: { symbole: 'USD', decimales: 2 } };
export const BOUTEILLES_PAR_PAQUET = 12;

export function formaterMontant(montant, devise) {
  const regle = DEVISES[devise];
  if (!regle) throw new RangeError(`Devise inconnue : ${devise}`);
  const parties = typeof montant === 'string' && /^(-?)(\d+)(?:\.(\d+))?$/.exec(montant);
  if (!parties) throw new TypeError('Montant attendu sous forme de texte décimal');

  const [, signe, entier, fraction = ''] = parties;
  // Un excès de décimales signale une erreur en amont : ne pas l'arrondir en silence.
  if (/[1-9]/.test(fraction.slice(regle.decimales))) {
    throw new RangeError(`Trop de décimales pour ${devise}`);
  }
  const milliers = entier.replace(/\B(?=(\d{3})+$)/g, ESPACE);
  const decimales = regle.decimales
    ? `,${fraction.slice(0, regle.decimales).padEnd(regle.decimales, '0')}`
    : '';
  return `${signe}${milliers}${decimales}${ESPACE}${regle.symbole}`;
}

const accorder = (n, mot) => `${n} ${mot}${n > 1 ? 's' : ''}`;

/** 125 → « 10 paquets et 5 bouteilles » */
export function formaterStock(bouteilles) {
  if (!Number.isSafeInteger(bouteilles) || bouteilles < 0) {
    throw new RangeError('Le stock doit être un nombre entier positif ou nul');
  }
  const paquets = Math.floor(bouteilles / BOUTEILLES_PAR_PAQUET);
  const reste = bouteilles % BOUTEILLES_PAR_PAQUET;
  if (paquets === 0) return accorder(reste, 'bouteille');
  if (reste === 0) return accorder(paquets, 'paquet');
  return `${accorder(paquets, 'paquet')} et ${accorder(reste, 'bouteille')}`;
}

const formatDate = new Intl.DateTimeFormat('fr-FR', {
  timeZone: 'Africa/Kinshasa', dateStyle: 'short', timeStyle: 'short',
});

/** Date ISO (UTC) → date et heure de Kinshasa. */
export function formaterDate(iso) {
  return formatDate.format(new Date(iso));
}

/** Date sans heure « 2026-12-26 » → « 26/12/2026 », sans décalage de fuseau. */
export const formaterJour = (jour) => jour.split('-').reverse().join('/');
