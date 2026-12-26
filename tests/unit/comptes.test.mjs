import test from 'node:test';
import assert from 'node:assert/strict';
import { genererMotDePasse, traiter } from '../../supabase/functions/comptes/logique.js';

const creation = { action: 'creer', nom: 'Vendeur', email: 'v@test.invalid', role: 'seller' };

/** `echecs` : nom d'appel → erreur renvoyée. */
function simuler(echecs = {}) {
  const appels = [];
  const noter = (nom, data = {}) => { appels.push(nom); return echecs[nom] ? { data: {}, error: echecs[nom] } : { data, error: null }; };
  return {
    appels,
    appelant: { rpc: async (nom) => noter(nom) },
    admin: { auth: { admin: {
      createUser: async () => noter('createUser', { user: { id: 'u1' } }),
      updateUserById: async () => noter('updateUserById'),
      deleteUser: async () => noter('deleteUser'),
    } } },
  };
}
const essayer = async (demande, echecs) => {
  const s = simuler(echecs);
  return { ...(await traiter({ ...s, demande })), appels: s.appels };
};
const refus = { message: 'refus' };

test('mots de passe provisoires : différents, avec lettres et chiffres', () => {
  const liste = Array.from({ length: 500 }, genererMotDePasse);
  assert.equal(new Set(liste).size, 500);
  for (const m of liste) assert.match(m, /^[a-hjkmnp-z]{4}-[2-9]{4}-[a-hjkmnp-z]{4}$/);
});

test('création : droits vérifiés avant la clé secrète, compte retiré si le profil échoue', async () => {
  const ok = await essayer(creation);
  assert.equal(ok.statut, 201);
  assert.ok(ok.corps.motDePasse);
  assert.deepEqual(ok.appels, ['verifier_creation_compte', 'createUser', 'creer_profil']);
  const interdit = await essayer(creation, { verifier_creation_compte: refus });
  assert.equal(interdit.statut, 403);
  assert.deepEqual(interdit.appels, ['verifier_creation_compte']);
  const sansProfil = await essayer(creation, { creer_profil: refus });
  assert.equal(sansProfil.appels.at(-1), 'deleteUser');
  assert.equal(sansProfil.corps.motDePasse, undefined);
  assert.match((await essayer(creation, { createUser: { code: 'email_exists' } })).corps.erreur, /déjà utilisée/);
});

test('réinitialisation : compte bloqué avant le changement, rien de révélé en cas d’échec', async () => {
  const demande = { action: 'reinitialiser', id: 'u1' };
  const ok = await essayer(demande);
  assert.deepEqual(ok.appels, ['commencer_reinitialisation', 'updateUserById', 'terminer_reinitialisation']);
  assert.ok(ok.corps.motDePasse);
  const interdit = await essayer(demande, { commencer_reinitialisation: refus });
  assert.deepEqual([interdit.statut, interdit.appels], [403, ['commencer_reinitialisation']]);
  for (const etape of ['updateUserById', 'terminer_reinitialisation']) {
    const r = await essayer(demande, { [etape]: refus });
    assert.deepEqual([r.statut, r.corps.motDePasse], [500, undefined]);
  }
});

test('demandes invalides refusées sans aucun appel', async () => {
  for (const d of [null, {}, { action: 'supprimer' }, { ...creation, nom: '' }, { ...creation, email: 'x' }]) {
    const r = await essayer(d);
    assert.deepEqual([r.statut, r.appels], [400, []]);
  }
});
