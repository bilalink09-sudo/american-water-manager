// Calculs d'aperçu pour l'écran, en centimes entiers : jamais de nombre à
// virgule flottante. PostgreSQL refait le calcul et refuse tout écart.

function enCentimes(texte) {
  const parties = typeof texte === 'string' && /^(\d+)(?:\.(\d{1,2}))?$/.exec(texte);
  if (!parties) throw new TypeError('Montant attendu sous forme de texte décimal');
  return BigInt(parties[1]) * 100n + BigInt((parties[2] ?? '').padEnd(2, '0'));
}

const enTexte = (centimes) => {
  const signe = centimes < 0n ? '-' : '';
  const chiffres = String(centimes < 0n ? -centimes : centimes).padStart(3, '0');
  return `${signe}${chiffres.slice(0, -2)}.${chiffres.slice(-2)}`;
};

/** Les montants doivent être dans la même devise. */
export const additionner = (montants) => enTexte(montants.reduce((somme, m) => somme + enCentimes(m), 0n));
export const soustraire = (a, b) => enTexte(enCentimes(a) - enCentimes(b));
export const multiplier = (prix, quantite) => enTexte(enCentimes(prix) * BigInt(quantite));
/** Négatif si a < b, nul si égaux, positif si a > b. */
export const comparer = (a, b) => Number(enCentimes(a) - enCentimes(b));

/** Aperçu d'un change, arrondi comme le serveur. `taux` : CDF pour 1 USD. */
export function convertir(montant, devise, taux) {
  const [entier, fraction = ''] = taux.split('.');
  const millioniemes = BigInt(entier) * 1000000n + BigInt(fraction.padEnd(6, '0'));
  const diviser = (a, b) => (2n * a + b) / (2n * b); // au plus proche, moitié vers le haut
  return devise === 'USD'
    ? enTexte(diviser(enCentimes(montant) * millioniemes, 100000000n) * 100n)
    : enTexte(diviser(enCentimes(montant) * 1000000n, millioniemes));
}
