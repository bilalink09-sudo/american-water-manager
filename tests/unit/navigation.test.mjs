import test from 'node:test';
import assert from 'node:assert/strict';
import { pagesAutorisees, trouverPage } from '../../app/js/core/navigation.js';
import { traduireErreur } from '../../app/js/core/supabase.js';

test('le menu dépend du rôle', () => {
  const chemins = (role) => pagesAutorisees(role).map((p) => p.chemin);
  assert.deepEqual(chemins('seller'), ['tableau-de-bord', 'ventes', 'clients', 'commerciaux', 'stock', 'caisse', 'mon-compte']);
  assert.ok(!chemins('admin').includes('audit'));
  assert.ok(chemins('super_admin').includes('audit'));
  assert.deepEqual(chemins(undefined), []);
});

test('une adresse inconnue ou interdite ne mène à aucune page', () => {
  assert.equal(trouverPage('', 'seller').chemin, 'tableau-de-bord');
  assert.equal(trouverPage('#/mon-compte', 'seller').chemin, 'mon-compte');
  assert.equal(trouverPage('#/audit', 'seller'), null);
  assert.equal(trouverPage('#/inconnue', 'super_admin'), null);
  assert.equal(trouverPage('#/clients/abc', 'seller').detail, 'abc');
  assert.equal(trouverPage('#/clients', 'seller').detail, undefined);
  for (const f of ['#/stock/abc', '#/clients/a/b']) assert.equal(trouverPage(f, 'seller'), null);
});

test('seuls nos propres messages sont montrés à l’utilisateur', () => {
  assert.equal(traduireErreur({ code: 'P0001', message: 'Stock insuffisant', details: 'stock_insuffisant' }, 400).message, 'Stock insuffisant');
  assert.doesNotMatch(traduireErreur({ code: '42501', message: 'permission denied for table sales' }, 403).message, /table/);
  assert.doesNotMatch(traduireErreur({ code: '23514', message: 'violates check constraint' }, 400).message, /constraint/);
  assert.equal(traduireErreur({ message: 'JWT expired' }, 401).code, 'session_expiree');
  assert.equal(traduireErreur({ message: 'Failed to fetch' }, 0).code, 'reseau');
});
