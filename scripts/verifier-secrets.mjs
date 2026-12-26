// Refuse les secrets dans les fichiers suivis par Git ou sur le point de l'être.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const MOTIFS = [
  ['clé secrète Supabase', /sb_secret_[A-Za-z0-9_-]{8,}/],
  ['jeton personnel Supabase', /\bsbp_[a-f0-9]{20,}/],
  ['jeton GitHub', /\b(?:gh[pousr]_|github_pat_)[A-Za-z0-9_]{20,}/],
  ['clé privée', /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ['adresse PostgreSQL avec mot de passe', /postgres(?:ql)?:\/\/[^\s:/@]+:[^\s@]+@/],
];

export function chercherSecrets(texte) {
  const trouves = MOTIFS.filter(([, motif]) => motif.test(texte)).map(([nom]) => nom);
  for (const [, charge] of texte.matchAll(/eyJ[\w-]+\.(eyJ[\w-]+)\.[\w-]+/g)) {
    if (Buffer.from(charge, 'base64url').toString().includes('service_role')) {
      trouves.push('ancienne clé service_role');
    }
  }
  return trouves;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const fichiers = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'])
    .toString().split('\0').filter((f) => f && existsSync(f));
  let erreurs = 0;
  for (const fichier of fichiers) {
    for (const nom of chercherSecrets(readFileSync(fichier, 'utf8'))) {
      console.error(`${fichier} : ${nom}`); // la valeur n'est jamais affichée
      erreurs += 1;
    }
  }
  console.log(`${fichiers.length} fichiers contrôlés, ${erreurs} secret(s) trouvé(s).`);
  process.exitCode = erreurs ? 1 : 0;
}
