import test from 'node:test';
import assert from 'node:assert/strict';
import { validerConfig } from '../../app/js/core/config.js';

const valide = {
  environnement: 'test',
  supabaseUrl: 'https://abcdefghij.supabase.co',
  supabaseClePublique: 'sb_publishable_exemple',
};

test('accepte une configuration valide et ne garde que les champs connus', () => {
  assert.deepEqual({ ...validerConfig({ ...valide, autre: 'x' }) }, valide);
});

test('refuse une clé secrète ou ancienne, sans la recopier dans le message', () => {
  for (const cle of ['sb_' + 'secret_valeur', 'eyJhbGciOi.eyJyb2xlIjoi.sig', '', undefined]) {
    assert.throws(() => validerConfig({ ...valide, supabaseClePublique: cle }), (e) => {
      assert.match(e.message, /Clé Supabase refusée/);
      if (cle) assert.ok(!e.message.includes(cle));
      return true;
    });
  }
});

test('refuse une adresse non Supabase, non chiffrée ou le modèle non rempli', () => {
  for (const url of ['http://abc.supabase.co', 'https://abc.supabase.co.pirate.com', 'https://VOTRE-PROJET.supabase.co', undefined]) {
    assert.throws(() => validerConfig({ ...valide, supabaseUrl: url }), /Adresse Supabase/);
  }
});

test('refuse un environnement inconnu ou une configuration vide', () => {
  assert.throws(() => validerConfig({ ...valide, environnement: 'prod' }), /Environnement/);
  assert.throws(() => validerConfig(null), /Environnement/);
});
