import test from 'node:test';
import assert from 'node:assert/strict';
import { verifierProjet } from '../../scripts/verifier-projet.mjs';

const [URL_ESSAI, CLE] = ['https://abcdefghij.supabase.co', 'sb_publishable_exemple'];
const projet = ({ inscription = true, table = 401, comptes = 401 } = {}) => async (adresse) => {
  if (adresse.includes('/settings')) return Response.json({ disable_signup: inscription, external: { anonymous_users: false } });
  return Response.json([], { status: adresse.includes('/functions/') ? comptes : table });
};
const echecs = async (options) => (await verifierProjet(URL_ESSAI, CLE, projet(options))).filter(([, ok]) => !ok).map(([nom]) => nom);

test('projet bien réglé, puis chaque défaut signalé', async () => {
  assert.deepEqual(await echecs(), []);
  assert.deepEqual(await echecs({ inscription: false }), ['inscription publique fermée']);
  assert.equal((await echecs({ table: 200 })).length, 2); // table lisible par un visiteur
  assert.equal((await echecs({ table: 404 })).length, 2); // migrations absentes
  assert.deepEqual(await echecs({ comptes: 404 }), ['gestion des comptes déployée et fermée aux visiteurs']);
});

test('une clé secrète est refusée sans être recopiée', async () => {
  const secrete = ['sb', 'secret', 'valeur'].join('_');
  await assert.rejects(verifierProjet(URL_ESSAI, secrete, projet()), (e) => !e.message.includes(secrete));
});
