// Contrôle sans rien écrire les réglages d'un projet Supabase, vus par un visiteur :
// AWM_SUPABASE_URL=… AWM_SUPABASE_CLE_PUBLIQUE=sb_publishable_… node scripts/verifier-projet.mjs
import { pathToFileURL } from 'node:url';

/** Renvoie une liste de [contrôle, réussi]. */
export async function verifierProjet(url, cle, appeler = fetch) {
  if (!/^https:\/\/[a-z0-9]+\.supabase\.co$/.test(url ?? '')) throw new Error('AWM_SUPABASE_URL doit ressembler à https://reference.supabase.co');
  if (!/^sb_publishable_/.test(cle ?? '')) throw new Error('AWM_SUPABASE_CLE_PUBLIQUE doit être une clé sb_publishable_…, jamais une clé secrète.');
  const demander = async (chemin, options = {}) => {
    const r = await appeler(url + chemin, { ...options, headers: { apikey: cle, 'content-type': 'application/json' } });
    return { statut: r.status, corps: await r.json().catch(() => null) };
  };
  const refuse = ({ statut }) => statut === 401 || statut === 403;
  const reglages = await demander('/auth/v1/settings');
  if (reglages.statut !== 200) throw new Error(`Projet injoignable ou clé incorrecte (réponse ${reglages.statut}).`);
  const lectures = await Promise.all(['profiles', 'sales', 'products', 'cash_accounts', 'audit_logs'].map((t) => demander(`/rest/v1/${t}?select=*&limit=1`)));
  const fonction = await demander('/rest/v1/rpc/tableau_de_bord', { method: 'POST', body: '{}' });
  const comptes = await demander('/functions/v1/comptes', { method: 'POST', body: '{}' });
  return [
    ['inscription publique fermée', reglages.corps?.disable_signup === true],
    ['connexion anonyme fermée', reglages.corps?.external?.anonymous_users === false],
    ['tables installées et fermées aux visiteurs', lectures.every(refuse)],
    ['fonctions installées et fermées aux visiteurs', refuse(fonction)],
    ['gestion des comptes déployée et fermée aux visiteurs', refuse(comptes)],
  ];
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try {
    const resultats = await verifierProjet(process.env.AWM_SUPABASE_URL, process.env.AWM_SUPABASE_CLE_PUBLIQUE);
    for (const [nom, reussi] of resultats) console.log(`${reussi ? 'OK   ' : 'ÉCHEC'} ${nom}`);
    console.log('À vérifier à la main dans Supabase : mot de passe d’au moins 10 caractères, avec lettres et chiffres.');
    if (resultats.some(([, reussi]) => !reussi)) process.exitCode = 1;
  } catch (e) {
    console.error(`ÉCHEC : ${e.message}`);
    process.exitCode = 1;
  }
}
