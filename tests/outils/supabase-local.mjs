// Supabase de test : vraie base et vraie API (PostgREST) ; seul le service de
// connexion (GoTrue) est simulé, avec de vrais jetons signés.
import { spawn } from 'node:child_process';
import { createHmac, randomUUID } from 'node:crypto';
import { createServer } from 'node:net';
import { installerPostgrest, POSTGREST } from '../../scripts/installer-postgrest.mjs';
import { traiter } from '../../supabase/functions/comptes/logique.js';
import { creerBase } from './base.mjs';

const SECRET = 'cle-de-test-sans-valeur-0123456789abcdef';
export const URL_SUPABASE = 'https://abcdefghij.supabase.co';
export const MOT_DE_PASSE = 'motdepasse1';
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');

function jeton(sub, duree = 3600) {
  const maintenant = Math.floor(Date.now() / 1000);
  const corps = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub, role: 'authenticated', aud: 'authenticated', iat: maintenant, exp: maintenant + duree })}`;
  return `${corps}.${createHmac('sha256', SECRET).update(corps).digest('base64url')}`;
}

const portLibre = () => new Promise((ok) => {
  const s = createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => ok(port)); });
});

export async function creerSupabaseLocal() {
  installerPostgrest();
  const base = await creerBase();
  const port = await portLibre();
  await base.sql(`do $$ begin
    if not exists (select from pg_roles where rolname = 'awm_authenticator') then create role awm_authenticator login noinherit; end if;
  end $$; grant anon, authenticated to awm_authenticator`);
  const processus = spawn(POSTGREST, [], { stdio: ['ignore', 'pipe', 'pipe'], env: {
    PGRST_DB_URI: base.adresse('awm_authenticator'), PGRST_DB_SCHEMAS: 'public', PGRST_DB_ANON_ROLE: 'anon',
    PGRST_JWT_SECRET: SECRET, PGRST_SERVER_HOST: '127.0.0.1', PGRST_SERVER_PORT: String(port), PGRST_DB_POOL: '5',
  } });
  let journal = '';
  for (const flux of [processus.stdout, processus.stderr]) flux.on('data', (d) => { journal += d; });
  process.once('exit', () => processus.kill());
  const api = `http://127.0.0.1:${port}`;
  for (let i = 0; ; i += 1) {
    const pret = await fetch(`${api}/rpc/ma_session`, { method: 'POST', headers: { authorization: `Bearer ${jeton(base.admin.id)}` } }).then((r) => r.ok, () => false);
    if (pret) break;
    if (i > 100) throw new Error(`PostgREST ne démarre pas : ${journal}`);
    await new Promise((ok) => setTimeout(ok, 50));
  }

  const motsDePasse = new Map();
  const utilisateur = async (condition, valeur) => (await base.sql(`select id, email from auth.users where ${condition} = $1`, [valeur]))[0];
  const definirMotDePasse = async (id, motDePasse) => {
    motsDePasse.set(id, motDePasse);
    await base.changerMotDePasse(id);
  };
  // perdreReponse : la prochaine écriture est exécutée mais sa réponse n'arrive jamais.
  const etat = { horsLigne: false, dureeJeton: 3600, perdreReponse: false };

  /** Service d'administration de Supabase Auth, réservé à la clé secrète. */
  const admin = { auth: { admin: {
    async createUser({ email, password }) {
      if (await utilisateur('email', email)) return { data: {}, error: { code: 'email_exists' } };
      const id = randomUUID();
      await base.sql('insert into auth.users (id, email) values ($1, $2)', [id, email]);
      await definirMotDePasse(id, password);
      return { data: { user: { id } }, error: null };
    },
    async updateUserById(id, { password }) { await definirMotDePasse(id, password); return { data: {}, error: null }; },
    async deleteUser(id) { await base.sql('delete from auth.users where id = $1', [id]); return { data: {}, error: null }; },
  } } };
  const clientDe = (id) => ({ rpc: (fonction, args) => base.utilisateur(id).rpc(fonction, args)
    .then((data) => ({ data, error: null }), (error) => ({ data: null, error })) });

  /** Répond aux requêtes de l'application comme le ferait Supabase. */
  async function repondre(route) {
    if (etat.horsLigne) return route.abort('internetdisconnected');
    const requete = route.request();
    const { pathname, search, searchParams } = new URL(requete.url());
    const entetes = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*', 'access-control-expose-headers': '*' };
    const json = (status, corps) => route.fulfill({ status, headers: { ...entetes, 'x-supabase-api-version': '2024-01-01' }, json: corps });
    if (requete.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: entetes });

    if (pathname.startsWith('/rest/v1/')) {
      const envoyes = await requete.allHeaders();
      // La passerelle Supabase remplace la clé publiable par le rôle visiteur.
      const autorisation = envoyes.authorization?.includes('sb_publishable_') ? {} : { authorization: envoyes.authorization };
      const r = await fetch(`${api}/${pathname.slice(9)}${search}`, { method: requete.method(), body: requete.postData() ?? undefined,
        headers: { 'content-type': 'application/json', ...autorisation, ...(envoyes.prefer && { prefer: envoyes.prefer }) } });
      if (etat.perdreReponse && pathname.startsWith('/rest/v1/rpc/')) {
        if (etat.perdreReponse === 'puis coupure') etat.horsLigne = true;
        etat.perdreReponse = false;
        await r.text();
        return route.abort('connectionreset');
      }
      return route.fulfill({ status: r.status, headers: { ...entetes, 'content-type': r.headers.get('content-type') ?? 'application/json' }, body: await r.text() });
    }

    const compte = async () => utilisateur('id', JSON.parse(Buffer.from((await requete.allHeaders()).authorization.split('.')[1], 'base64url')).sub);
    const session = (u) => ({ access_token: jeton(u.id, etat.dureeJeton), token_type: 'bearer', expires_in: etat.dureeJeton,
      expires_at: Math.floor(Date.now() / 1000) + etat.dureeJeton, refresh_token: `r-${u.id}`, user: { ...u, aud: 'authenticated' } });
    if (pathname === '/auth/v1/token') {
      const corps = requete.postDataJSON();
      const u = searchParams.get('grant_type') === 'refresh_token'
        ? await utilisateur('id', corps.refresh_token.slice(2)) : await utilisateur('email', corps.email);
      const valide = u && (corps.refresh_token || corps.password === (motsDePasse.get(u.id) ?? MOT_DE_PASSE));
      return valide ? json(200, session(u)) : json(400, { code: 'invalid_credentials', message: 'Invalid login credentials' });
    }
    if (pathname === '/auth/v1/user') {
      const u = await compte();
      if (requete.method() === 'PUT') {
        const { password } = requete.postDataJSON();
        if (password === motsDePasse.get(u.id)) return json(422, { code: 'same_password', message: 'same' });
        if (!/[a-z]/i.test(password) || !/\d/.test(password)) return json(422, { code: 'weak_password', message: 'weak' });
        await definirMotDePasse(u.id, password);
      }
      return json(200, { ...u, aud: 'authenticated' });
    }
    if (pathname === '/functions/v1/comptes') {
      const { statut, corps } = await traiter({ appelant: clientDe((await compte()).id), admin, demande: requete.postDataJSON() });
      return json(statut, corps);
    }
    if (pathname === '/auth/v1/logout') return route.fulfill({ status: 204, headers: entetes });
    return json(404, { message: `non simulé : ${pathname}` });
  }

  return {
    base, etat, repondre,
    email: async (u) => (await utilisateur('id', u.id)).email,
    async fermer() {
      const arret = new Promise((ok) => processus.once('exit', ok));
      processus.kill();
      await arret;
      await base.fermer();
    },
  };
}
