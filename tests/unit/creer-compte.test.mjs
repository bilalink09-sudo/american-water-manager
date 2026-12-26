import test from 'node:test';
import assert from 'node:assert/strict';
import { creerCompte } from '../../supabase/functions/creer-compte/logique.js';

const demande = { nom: 'Vendeur', email: 'v@test.invalid', motDePasse: 'motdepasse1', role: 'seller' };

function simuler({ droit = null, profil = null, creation = null } = {}) {
  const appels = [];
  return {
    appels,
    appelant: { rpc: async (nom) => { appels.push(nom); return { error: nom === 'creer_profil' ? profil : droit }; } },
    admin: { auth: { admin: {
      createUser: async () => { appels.push('createUser'); return creation ? { data: {}, error: creation } : { data: { user: { id: 'u1' } } }; },
      deleteUser: async (id) => { appels.push(`deleteUser ${id}`); return {}; },
    } } },
  };
}

test('crée le compte puis le profil', async () => {
  const s = simuler();
  assert.equal((await creerCompte({ ...s, demande })).statut, 201);
  assert.deepEqual(s.appels, ['verifier_creation_compte', 'createUser', 'creer_profil']);
});

test('sans le droit, la clé secrète n’est jamais utilisée', async () => {
  const s = simuler({ droit: { message: 'refus' } });
  assert.equal((await creerCompte({ ...s, demande })).statut, 403);
  assert.deepEqual(s.appels, ['verifier_creation_compte']);
});

test('si le profil échoue, le compte de connexion est retiré', async () => {
  const s = simuler({ profil: { message: 'refus' } });
  assert.equal((await creerCompte({ ...s, demande })).statut, 400);
  assert.equal(s.appels.at(-1), 'deleteUser u1');
});

test('demande invalide ou adresse déjà prise', async () => {
  for (const d of [null, { ...demande, nom: '' }, { ...demande, email: 'x' }, { ...demande, motDePasse: 'court' }]) {
    const s = simuler();
    assert.equal((await creerCompte({ ...s, demande: d })).statut, 400);
    assert.deepEqual(s.appels, []);
  }
  const s = simuler({ creation: { code: 'email_exists' } });
  assert.match((await creerCompte({ ...s, demande })).corps.erreur, /déjà utilisée/);
});
