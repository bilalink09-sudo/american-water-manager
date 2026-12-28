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
export function formaterStock(bouteilles, parPaquet = BOUTEILLES_PAR_PAQUET) {
  if (!Number.isSafeInteger(bouteilles) || bouteilles < 0) {
    throw new RangeError('Le stock doit être un nombre entier positif ou nul');
  }
  const paquets = Math.floor(bouteilles / parPaquet);
  const reste = bouteilles % parPaquet;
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

const formatJour = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Kinshasa', year: 'numeric', month: '2-digit', day: '2-digit' });
/** Journée en cours à Kinshasa, « 2026-12-26 ». */
export const jourKinshasa = (instant = new Date()) => formatJour.format(instant);

/** Date sans heure « 2026-12-26 » → « 26/12/2026 », sans décalage de fuseau. */
export const formaterJour = (jour) => jour.split('-').reverse().join('/');

/** Saisie « 10 500 » ou « 12,50 » → texte décimal pour le serveur. Aucun passage par un nombre flottant. */
export function lireMontant(saisie, devise, { zero = false } = {}) {
  const texte = saisie.replace(/[\s\u00a0\u202f]/g, '').replace(',', '.');
  const motif = DEVISES[devise].decimales ? /^\d{1,15}(\.\d{1,2})?$/ : /^\d{1,15}$/;
  if (!motif.test(texte) || (!zero && !/[1-9]/.test(texte))) {
    throw new Error(devise === 'CDF' ? 'Montant invalide : indiquez un nombre entier de francs.' : 'Montant invalide.');
  }
  return texte;
}

/** Taux de change saisi, « CDF pour 1 USD », six décimales au plus. */
export function lireTaux(saisie) {
  const texte = saisie.replace(/[\s\u00a0\u202f]/g, '').replace(',', '.');
  if (!/^\d{1,9}(\.\d{1,6})?$/.test(texte) || !/[1-9]/.test(texte)) throw new Error('Taux invalide : indiquez combien de FC valent 1 USD.');
  return texte;
}

/** Saisie d'une quantité entière ; vide = 0. */
export function lireQuantite(saisie) {
  const texte = saisie.replace(/[\s\u00a0\u202f]/g, '');
  if (!/^\d{0,6}$/.test(texte)) throw new Error('Quantité invalide : indiquez un nombre entier.');
  return Number(texte);
}

/** Champ date-heure du formulaire, saisi à l'heure de Kinshasa (UTC+1 toute l'année). */
export const lireDateHeure = (saisie) => (saisie ? `${saisie}:00+01:00` : null);

/** Repère court d'une vente sans numéro officiel, identique sur le reçu provisoire et chez le responsable. */
export const repere = (cle) => cle.slice(0, 8).toUpperCase();
