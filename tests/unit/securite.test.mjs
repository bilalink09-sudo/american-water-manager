import test from 'node:test';
import assert from 'node:assert/strict';
import { masquer } from '../../app/js/core/journal.js';
import { chercherSecrets } from '../../scripts/verifier-secrets.mjs';

// Valeurs assemblées pour ne pas déclencher le contrôle sur ce fichier.
const jeton = (role) => ['eyJhbGciOiJIUzI1NiJ9', Buffer.from(JSON.stringify({ role })).toString('base64url'), 'signature'].join('.');

test('le journal masque mots de passe, jetons et adresses', () => {
  const sortie = JSON.stringify(masquer({
    password: 'abc123',
    liste: [{ access_token: 'xyz789' }],
    erreur: new Error(`refus pour jean@exemple.cd avec ${jeton('authenticated')}`),
    reference: 'V-001',
  }));
  for (const fuite of ['abc123', 'xyz789', 'jean@', 'eyJ']) assert.ok(!sortie.includes(fuite), fuite);
  assert.ok(sortie.includes('V-001'));
});

test('le contrôle détecte les secrets et ignore les valeurs publiques', () => {
  assert.deepEqual(chercherSecrets('sb_' + 'secret_abcdefgh123'), ['clé secrète Supabase']);
  assert.deepEqual(chercherSecrets(jeton('service_' + 'role')), ['ancienne clé service_role']);
  assert.equal(chercherSecrets('postgresql://postgres' + ':motdepasse@hote/db').length, 1);
  assert.deepEqual(chercherSecrets(`sb_publishable_abcdefgh123 ${jeton('anon')}`), []);
});
