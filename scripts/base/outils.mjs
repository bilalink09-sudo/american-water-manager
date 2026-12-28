// Outils communs à la sauvegarde et à la restauration. Aucun paquet npm : seulement
// les programmes de PostgreSQL (version 17 ou plus récente pour Supabase), tar et age.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export const EMPREINTES = readFileSync(new URL('empreintes.sql', import.meta.url), 'utf8');
export const lireEmpreintes = (texte) => Object.fromEntries(texte.split('\n').filter((l) => l.startsWith('{'))
  .map((l) => { const { objet, nombre, empreinte } = JSON.parse(l); return [objet, `${nombre} ${empreinte}`.trim()]; }));

export function exiger(nom, explication) {
  const valeur = process.env[nom];
  if (!valeur) throw new Error(`Variable ${nom} absente : ${explication}`);
  return valeur;
}

/** Sépare le mot de passe de l'adresse : il ne doit pas apparaître dans la liste des processus. */
export function connexion() {
  const adresse = new URL(exiger('AWM_BASE_URL', 'adresse de connexion PostgreSQL, sans jamais l’enregistrer dans Git.'));
  const motDePasse = decodeURIComponent(adresse.password);
  adresse.password = '';
  return { adresse: adresse.href, env: { ...process.env, AWM_BASE_URL: '', ...(motDePasse && { PGPASSWORD: motDePasse }) } };
}

export function lancer(programme, args, options = {}) {
  try {
    return execFileSync(programme, args, { encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], maxBuffer: 2 ** 30, ...options });
  } catch (e) {
    throw new Error(e.code === 'ENOENT' ? `Programme « ${programme} » absent.` : `${programme} a échoué : ${String(e.stderr ?? e.message).trim()}`, { cause: e });
  }
}

/** Dossier lisible par ce seul compte, effacé quoi qu'il arrive. */
export async function dansDossierPrive(action) {
  const dossier = mkdtempSync(join(tmpdir(), 'awm-sauvegarde-'));
  try { return await action(dossier); } finally { rmSync(dossier, { recursive: true, force: true }); }
}

export async function principal(action) {
  process.umask(0o077);
  try { await action(); } catch (e) {
    console.error(`ÉCHEC : ${e.message}`);
    process.exitCode = 1;
  }
}
