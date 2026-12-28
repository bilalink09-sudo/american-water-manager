// Sauvegarde complète et chiffrée : node scripts/sauvegarder.mjs <dossier>
// AWM_BASE_URL : connexion à la base. AWM_CLE_SAUVEGARDE : clé publique age (age1…).
// La clé publique ne permet pas de relire la sauvegarde : seule la clé privée le peut.
import { spawn } from 'node:child_process';
import { renameSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { connexion, dansDossierPrive, EMPREINTES, exiger, lancer, lireEmpreintes, principal } from './base/outils.mjs';

await principal(() => dansDossierPrive(async (prive) => {
  const destination = process.argv[2];
  if (!destination) throw new Error('indiquer le dossier où ranger la sauvegarde.');
  const cle = exiger('AWM_CLE_SAUVEGARDE', 'clé publique age, qui commence par « age1 ».');
  if (!/^age1[a-z0-9]+$/.test(cle)) throw new Error('AWM_CLE_SAUVEGARDE doit être une clé publique (age1…), jamais la clé privée.');
  const { adresse, env } = connexion();

  // Une seule vue figée de la base pour les données et les empreintes, même si l'on vend pendant ce temps.
  const psql = spawn('psql', ['-XqAt', '-v', 'ON_ERROR_STOP=1', '-d', adresse], { env, stdio: ['pipe', 'pipe', 'pipe'] });
  let erreurs = '';
  psql.stderr.on('data', (d) => { erreurs += d; });
  psql.stdin.on('error', () => {});
  const fin = new Promise((ok) => { psql.once('error', () => ok(-1)); psql.once('close', ok); });
  const lignes = createInterface({ input: psql.stdout })[Symbol.asyncIterator]();
  try {
    psql.stdin.write('begin isolation level repeatable read;\nselect pg_export_snapshot();\n');
    const { value: vue } = await lignes.next();
    if (!vue) throw new Error(`connexion impossible. ${erreurs.trim()}`);
    const exporter = (fichier, ...choix) => lancer('pg_dump',
      ['--format=custom', '--no-owner', '--lock-wait-timeout=30s', `--snapshot=${vue}`, `--file=${join(prive, fichier)}`, ...choix, '-d', adresse], { env });
    exporter('application.dump', '-n', 'public', '-n', 'private', '-n', 'supabase_migrations');
    exporter('comptes.dump', '--data-only', '-t', 'auth.users', '-t', 'auth.identities');

    psql.stdin.end(`${EMPREINTES}\ncommit;\n`);
    let texte = '';
    for (let l = await lignes.next(); !l.done; l = await lignes.next()) texte += `${l.value}\n`;
    if (await fin !== 0) throw new Error(`empreintes impossibles. ${erreurs.trim()}`);
    const date = new Date().toISOString();
    const empreintes = lireEmpreintes(texte);
    writeFileSync(join(prive, 'manifeste.json'), JSON.stringify({ format: 1, date, empreintes }, null, 1));

    lancer('tar', ['-cf', join(prive, 'tout.tar'), '-C', prive, 'manifeste.json', 'application.dump', 'comptes.dump']);
    const fichier = join(destination, `american-water-${date.slice(0, 19).replaceAll(':', '')}Z.age`);
    // Nom provisoire : un fichier incomplet ne peut pas passer pour une sauvegarde.
    lancer('age', ['-r', cle, '-o', `${fichier}.partiel`, join(prive, 'tout.tar')]);
    renameSync(`${fichier}.partiel`, fichier);
    console.log(`Sauvegarde : ${fichier} (${Math.ceil(statSync(fichier).size / 1024)} Kio)`);
    const incoherences = empreintes['incohérences'];
    if (incoherences !== '0') throw new Error(`sauvegarde faite, mais la base contient ${incoherences} incohérence(s) : à examiner.`);
  } finally {
    psql.kill();
  }
}));
