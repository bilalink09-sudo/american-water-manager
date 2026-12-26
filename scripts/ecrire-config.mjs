// Écrit app/config.json à partir des variables d'environnement (déploiement).
import { writeFile } from 'node:fs/promises';
import { validerConfig } from '../app/js/core/config.js';

try {
  const config = validerConfig({
    environnement: process.env.AWM_ENVIRONNEMENT,
    supabaseUrl: process.env.AWM_SUPABASE_URL,
    supabaseClePublique: process.env.AWM_SUPABASE_CLE_PUBLIQUE,
  });
  const cible = new URL('../app/config.json', import.meta.url);
  await writeFile(cible, `${JSON.stringify(config, null, 2)}\n`);
  console.log(`app/config.json écrit (${config.environnement}).`);
} catch (erreur) {
  console.error(erreur.message);
  process.exitCode = 1;
}
