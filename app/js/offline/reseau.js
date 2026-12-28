// État de la connexion. Un échec réel compte plus que navigator.onLine, qui
// annonce « en ligne » dès qu'un Wi-Fi est capté, même sans Internet.

const RYTHME = 15_000;
let adresse = null;
let horsLigne = false;
let sonde = null;
const abonnes = new Set();

const prevenir = () => { for (const action of abonnes) action(horsLigne); };

function changer(etat) {
  if (horsLigne === etat) return;
  horsLigne = etat;
  prevenir();
}

/** Réalise la promesse, ou échoue après `delai` : un réseau très lent ne bloque pas l'écran. */
export function avecDelai(promesse, delai) {
  let minuterie;
  const limite = new Promise((_, echec) => { minuterie = setTimeout(() => echec(new Error('délai dépassé')), delai); });
  return Promise.race([promesse, limite]).finally(() => clearTimeout(minuterie));
}

export const reseau = {
  get horsLigne() { return horsLigne; },
  signalerCoupure: () => changer(true),
  /** Appelle `action(horsLigne)` à chaque changement. */
  surChangement(action) { abonnes.add(action); },
  /** Vérifie si le serveur répond. Renvoie true s'il est joignable. */
  verifier() {
    if (!navigator.onLine) { changer(true); return Promise.resolve(false); }
    sonde ??= avecDelai(fetch(`${adresse}/auth/v1/health`, { mode: 'no-cors', cache: 'no-store' }), 6000)
      .then(() => true, () => false)
      .then((joignable) => { sonde = null; changer(!joignable); return joignable; });
    return sonde;
  },
  demarrer(supabaseUrl) {
    adresse = supabaseUrl;
    horsLigne = !navigator.onLine;
    addEventListener('offline', () => changer(true));
    addEventListener('online', () => reseau.verifier());
    document.addEventListener('visibilitychange', () => { if (horsLigne && !document.hidden) reseau.verifier(); });
    setInterval(() => { if (horsLigne) reseau.verifier(); }, RYTHME);
  },
};
