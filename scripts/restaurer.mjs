// Restauration dans un projet Supabase NEUF : node scripts/restaurer.mjs <sauvegarde.age>
// AWM_BASE_URL : connexion au projet neuf. AWM_CLE_PRIVEE : fichier contenant la clé privée age.
// Refuse un projet qui contient déjà quelque chose. Tout réussit, ou rien n'est écrit.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { connexion, dansDossierPrive, EMPREINTES, exiger, lancer, lireEmpreintes, principal } from './base/outils.mjs';

// Un projet neuf peut ouvrir d'office les nouvelles tables à tous : à fermer avant de créer quoi que ce soit.
const FERMER = ['tables', 'sequences', 'functions']
  .map((t) => `alter default privileges in schema public revoke all on ${t} from anon, authenticated, service_role;`).join('\n')
  + '\nalter default privileges revoke execute on functions from public;\n';

await principal(() => dansDossierPrive(async (prive) => {
  const fichier = process.argv[2];
  if (!fichier) throw new Error('indiquer le fichier de sauvegarde.');
  const cle = exiger('AWM_CLE_PRIVEE', 'chemin du fichier contenant la clé privée age.');
  const { adresse, env } = connexion();
  const psql = (sql, ...choix) => lancer('psql', ['-XqAt', '-v', 'ON_ERROR_STOP=1', ...choix, '-d', adresse], { env, input: sql });

  lancer('age', ['-d', '-i', cle, '-o', join(prive, 'tout.tar'), fichier], { stdio: ['inherit', 'pipe', 'pipe'] });
  lancer('tar', ['-xf', join(prive, 'tout.tar'), '-C', prive, 'manifeste.json', 'application.dump', 'comptes.dump']);
  const manifeste = JSON.parse(readFileSync(join(prive, 'manifeste.json'), 'utf8'));
  if (manifeste.format !== 1) throw new Error('format de sauvegarde inconnu.');
  console.log(`Sauvegarde du ${manifeste.date}`);

  const present = psql(`select (select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname in ('public', 'private', 'supabase_migrations') and c.relkind = 'r') + (select count(*) from auth.users)`).trim();
  if (present !== '0') throw new Error('ce projet n’est pas vide : restaurer uniquement dans un projet neuf. Rien n’a été modifié.');

  // Le schéma public et les droits par défaut appartiennent au projet neuf.
  const liste = join(prive, 'liste');
  writeFileSync(liste, lancer('pg_restore', ['-l', join(prive, 'application.dump')]).split('\n')
    .filter((l) => !/ (DEFAULT ACL|SCHEMA - public|(ACL|COMMENT) - SCHEMA public)( |$)/.test(l)).join('\n'));
  const script = (nom, ...choix) => lancer('pg_restore', ['--no-owner', '-f', '-', ...choix, join(prive, nom)]);
  psql([FERMER, script('comptes.dump'), script('application.dump', '-L', liste)].join('\n'), '--single-transaction', '-o', '/dev/null');

  const constate = lireEmpreintes(psql(EMPREINTES));
  const objets = [...new Set([...Object.keys(manifeste.empreintes), ...Object.keys(constate)])];
  const ecarts = objets.filter((o) => manifeste.empreintes[o] !== constate[o]);
  if (ecarts.length) throw new Error(`données restaurées mais différentes de l'original, ne pas utiliser ce projet : ${ecarts.join(', ')}.`);
  console.log(`Restauration conforme : ${objets.length} contrôles identiques (données, règles et droits).`);
}));
