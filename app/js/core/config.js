// Configuration publique de l'application. Module partagé par le navigateur
// et par scripts/ecrire-config.mjs : les mêmes contrôles s'appliquent partout.

const ENVIRONNEMENTS = ['test', 'production'];

export class ErreurConfiguration extends Error {}

/** Vérifie la configuration ; n'accepte que la clé publiable de Supabase. */
export function validerConfig(brut) {
  const { environnement, supabaseUrl, supabaseClePublique } = brut ?? {};

  if (!ENVIRONNEMENTS.includes(environnement)) {
    throw new ErreurConfiguration('Environnement invalide : « test » ou « production » attendu.');
  }
  if (!/^https:\/\/[a-z0-9]+\.supabase\.co$/.test(supabaseUrl ?? '')) {
    throw new ErreurConfiguration('Adresse Supabase invalide ou non renseignée.');
  }
  // Liste d'autorisation : une clé secrète ou une ancienne clé est refusée,
  // et n'est jamais recopiée dans le message d'erreur.
  if (!/^sb_publishable_[A-Za-z0-9_-]+$/.test(supabaseClePublique ?? '')) {
    throw new ErreurConfiguration('Clé Supabase refusée : seule une clé « sb_publishable_… » est autorisée.');
  }
  return Object.freeze({ environnement, supabaseUrl, supabaseClePublique });
}

export async function chargerConfig() {
  const reponse = await fetch('config.json', { cache: 'no-cache' });
  if (reponse.status === 404) {
    throw new ErreurConfiguration("Application non configurée : le fichier config.json est absent.");
  }
  if (!reponse.ok) {
    throw new Error(`Lecture de config.json impossible (HTTP ${reponse.status})`);
  }
  let brut;
  try {
    brut = await reponse.json();
  } catch {
    throw new ErreurConfiguration('Le fichier config.json est illisible.');
  }
  return validerConfig(brut);
}
