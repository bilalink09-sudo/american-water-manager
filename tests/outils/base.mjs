// Prépare une base PostgreSQL neuve par fichier de test, avec les migrations.
// AWM_TEST_DATABASE_URL : serveur existant (CI). Sinon, un serveur temporaire est
// lancé avec les binaires PostgreSQL installés sur la machine.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, chownSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';

pg.types.setTypeParser(20, Number); // count() ; les montants NUMERIC restent du texte

const MIGRATIONS = new URL('../../supabase/migrations/', import.meta.url);
export const uuid = randomUUID;

/** Reproduit ce que Supabase fournit : rôles, schéma auth, droits par défaut trop larges. */
const SIMULATION_SUPABASE = `
  create schema auth;
  create table auth.users (id uuid primary key, email text unique, encrypted_password text not null default gen_random_uuid()::text);
  create function auth.uid() returns uuid language sql stable as
    $$ select (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')::uuid $$;
  create table auth.identities (user_id uuid not null references auth.users (id) on delete cascade, provider text not null);
`;

const DROITS = `
  grant usage on schema auth to awm_proprietaire, authenticated, anon, service_role;
  do $$ begin execute format('grant create on database %I to awm_proprietaire', current_database()); end $$;
  grant select, insert, references on auth.users, auth.identities to awm_proprietaire;
  grant create, usage on schema public to awm_proprietaire;
  grant usage on schema public to anon, authenticated, service_role;
  alter default privileges for role awm_proprietaire in schema public grant all on tables to anon, authenticated, service_role;
  alter default privileges for role awm_proprietaire in schema public grant all on sequences to anon, authenticated, service_role;
  alter default privileges for role awm_proprietaire in schema public grant all on functions to anon, authenticated, service_role;
`;

function demarrerServeur() {
  const racine = '/usr/lib/postgresql';
  const version = existsSync(racine) && readdirSync(racine).sort((a, b) => b - a)[0];
  if (!version) throw new Error('PostgreSQL introuvable : définir AWM_TEST_DATABASE_URL');
  const bin = join(racine, version, 'bin');
  const dossier = mkdtempSync(join(tmpdir(), 'awm-pg-'));
  const root = process.getuid() === 0; // PostgreSQL refuse de démarrer en root
  if (root) chownSync(dossier, +execFileSync('id', ['-u', 'postgres']), +execFileSync('id', ['-g', 'postgres']));
  const lancer = (outil, ...args) => (root
    ? execFileSync('runuser', ['-u', 'postgres', '--', join(bin, outil), ...args], { stdio: 'pipe', cwd: dossier })
    : execFileSync(join(bin, outil), args, { stdio: 'pipe', cwd: dossier }));
  const donnees = join(dossier, 'data');
  lancer('initdb', '-D', donnees, '-U', 'postgres', '-A', 'trust', '--no-sync');
  // Écoute uniquement sur un socket du dossier temporaire : aucun port, donc aucun conflit.
  lancer('pg_ctl', '-D', donnees, '-w', '-l', join(dossier, 'journal'), '-o', `-c listen_addresses='' -c fsync=off -k ${dossier}`, 'start');
  let actif = true;
  const arreter = () => {
    if (!actif) return;
    actif = false;
    lancer('pg_ctl', '-D', donnees, '-m', 'immediate', '-w', 'stop');
    rmSync(dossier, { recursive: true, force: true });
  };
  process.once('exit', arreter); // aussi en cas d'échec d'une migration
  return { options: { host: dossier, user: 'postgres', database: 'postgres' }, arreter };
}

function acces(bassin) {
  /** Exécute des requêtes dans une transaction, avec le rôle et le jeton que l'API utiliserait. */
  async function commeRole(role, id, action) {
    const c = await bassin.connect();
    try {
      await c.query('begin');
      await c.query("select set_config('request.jwt.claims', $1, true)", [id ? JSON.stringify({ sub: id }) : '']);
      await c.query(`set local role ${role}`);
      const resultat = await action(c);
      await c.query('commit');
      return resultat;
    } catch (e) {
      await c.query('rollback');
      throw e;
    } finally {
      c.release();
    }
  }

  function utilisateur(id, role = 'authenticated') {
    return {
      id,
      lire: (texte, params) => commeRole(role, id, (c) => c.query(texte, params)).then((r) => r.rows),
      /** Appelle une fonction de l'API avec des arguments nommés, comme PostgREST. */
      rpc: (nomFonction, args = {}) => {
        const cles = Object.keys(args);
        const liste = cles.map((k, i) => `${k} => $${i + 1}`).join(', ');
        const valeurs = cles.map((k) => (k === 'p_items' ? JSON.stringify(args[k]) : args[k]));
        return commeRole(role, id, (c) => c.query(`select public.${nomFonction}(${liste}) as r`, valeurs)).then((r) => r.rows[0]?.r);
      },
      transaction: (action) => commeRole(role, id, action),
    };
  }
  return { utilisateur };
}

export async function creerBase() {
  const url = process.env.AWM_TEST_DATABASE_URL;
  const serveur = url ? { options: { connectionString: url }, arreter() {} } : demarrerServeur();
  const nom = `awm_test_${randomUUID().replaceAll('-', '')}`;
  const cible = url
    ? { connectionString: Object.assign(new URL(url), { pathname: `/${nom}` }).href }
    : { ...serveur.options, database: nom };

  const racine = new pg.Client(serveur.options);
  await racine.connect();
  await racine.query('select pg_advisory_lock(4242)'); // les rôles sont communs à tout le serveur
  for (const [role, attributs] of [['anon', ''], ['authenticated', ''], ['service_role', 'nologin bypassrls'], ['awm_proprietaire', 'login bypassrls']]) {
    const { rowCount } = await racine.query('select from pg_roles where rolname = $1', [role]);
    if (!rowCount) await racine.query(`create role ${role} nosuperuser ${attributs || 'nologin'}`);
  }
  await racine.query('select pg_advisory_unlock(4242)');
  await racine.query(`create database ${nom}`);

  const bassin = new pg.Pool({ ...cible, max: 12 });
  const sql = (texte, params) => bassin.query(texte, params).then((r) => r.rows);
  await sql(SIMULATION_SUPABASE);
  await sql(DROITS);
  const { utilisateur } = acces(bassin);
  const client = await bassin.connect();
  await client.query('set role awm_proprietaire');
  for (const fichier of readdirSync(MIGRATIONS).filter((f) => f.endsWith('.sql')).sort()) {
    await client.query(`begin; ${readFileSync(new URL(fichier, MIGRATIONS), 'utf8')}; commit;`);
  }
  await client.query('reset role');
  client.release();

  let numero = 0;
  async function connexion() {
    const id = uuid();
    await sql('insert into auth.users (id, email) values ($1, $2)', [id, `u${numero += 1}@test.invalid`]);
    return id;
  }

  const idSuper = await connexion();
  const email = (await sql('select email from auth.users where id = $1', [idSuper]))[0].email;
  await sql("select private.creer_premier_super_admin($1, 'Super')", [email]);
  const superAdmin = utilisateur(idSuper);
  const changerMotDePasse = (id) => sql('update auth.users set encrypted_password = gen_random_uuid()::text where id = $1', [id]);
  /** Compte prêt à travailler : le mot de passe provisoire a déjà été remplacé. */
  async function creer(role) {
    const id = await connexion();
    await superAdmin.rpc('creer_profil', { p_user_id: id, p_full_name: `Compte ${role}`, p_role: role });
    await changerMotDePasse(id);
    const u = utilisateur(id);
    await u.rpc('confirmer_mot_de_passe');
    return u;
  }

  /** Adresse de connexion pour un autre programme (PostgREST, pg_dump). */
  const adresse = (role, base = nom) => {
    if (url) return Object.assign(new URL(cible.connectionString), { username: role, pathname: `/${base}` }).href;
    return `postgresql:///${base}?host=${encodeURIComponent(cible.host)}&user=${role}`;
  };

  /** Les connexions se ferment de façon asynchrone : attendre avant de supprimer une base. */
  async function supprimer(laquelle) {
    for (let i = 0; i < 100; i += 1) {
      const { rowCount } = await racine.query('select from pg_stat_activity where datname = $1', [laquelle]);
      if (!rowCount) break;
      await new Promise((ok) => setTimeout(ok, 20));
    }
    await racine.query(`drop database ${laquelle}`);
  }

  /** Projet Supabase vide, sur le même serveur, pour essayer une restauration. */
  async function projetNeuf() {
    const autre = `${nom}_${(numero += 1)}`;
    await racine.query(`create database ${autre}`);
    const b = new pg.Pool({ connectionString: adresse('postgres', autre), max: 4 });
    const requete = (texte, params) => b.query(texte, params).then((r) => r.rows);
    await requete(SIMULATION_SUPABASE);
    await requete(DROITS);
    return { adresse: adresse('awm_proprietaire', autre), sql: requete, ...acces(b),
      async fermer() { await b.end(); await supprimer(autre); } };
  }

  return {
    adresse, projetNeuf,
    sql, connexion, changerMotDePasse, utilisateur, creer, superAdmin,
    admin: await creer('admin'),
    vendeur: await creer('seller'),
    vendeur2: await creer('seller'),
    produit: (await sql('select id from public.products'))[0].id,
    principale: async (devise) => (await sql('select id from public.cash_accounts where user_id is null and currency = $1', [devise]))[0].id,
    stock: async () => (await sql('select bottles from public.stock_balances'))[0].bottles,
    solde: async (compte) => (await sql('select balance from public.cash_accounts where id = $1', [compte]))[0].balance,
    anomalies: () => sql('select * from private.anomalies()'),
    async fermer() {
      await bassin.end();
      await supprimer(nom);
      await racine.end();
      serveur.arreter();
    },
  };
}

/** Prédicat pour assert.rejects : refus métier ou d'accès avec ce code précis. */
export const refus = (code) => (e) => {
  if (e.detail === code) return true;
  throw new Error(`refus « ${code} » attendu, reçu : ${e.detail ?? e.code} — ${e.message}`);
};
