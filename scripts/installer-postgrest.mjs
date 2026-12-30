// Télécharge PostgREST, l'API utilisée par Supabase, pour les tests navigateur.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const VERSION = 'v18.0';
const EMPREINTE = '28729c0247706677e65ceeeea73f39601eddcd86006721593c888dc031e93776';
const dossier = fileURLToPath(new URL('../node_modules/.cache/postgrest/', import.meta.url));
export const POSTGREST = process.env.AWM_POSTGREST ?? `${dossier}postgrest`;

export function installerPostgrest() {
  if (existsSync(POSTGREST)) return;
  if (process.platform !== 'linux' || process.arch !== 'x64') {
    throw new Error('Installer PostgREST puis indiquer son chemin dans AWM_POSTGREST.');
  }
  // curl suit la configuration de proxy du système, contrairement à fetch.
  const archive = execFileSync('curl', ['-sSfL', '--retry', '3',
    `https://github.com/PostgREST/postgrest/releases/download/${VERSION}/postgrest-${VERSION}-linux-static-x86-64.tar.xz`], { maxBuffer: 5e7 });
  if (createHash('sha256').update(archive).digest('hex') !== EMPREINTE) throw new Error('Empreinte de PostgREST inattendue.');
  mkdirSync(dossier, { recursive: true });
  // Plusieurs fichiers de tests démarrent ensemble : chacun prépare sa copie,
  // puis la met en place d'un seul coup. Personne ne voit un fichier incomplet.
  const provisoire = mkdtempSync(`${dossier}installation-`);
  try {
    writeFileSync(`${provisoire}/archive.tar.xz`, archive);
    execFileSync('tar', ['xf', `${provisoire}/archive.tar.xz`, '-C', provisoire]);
    renameSync(`${provisoire}/postgrest`, POSTGREST);
  } finally {
    rmSync(provisoire, { recursive: true });
  }
}
