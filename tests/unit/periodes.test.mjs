import test from 'node:test';
import assert from 'node:assert/strict';
import { decalerJour, periode } from '../../app/js/core/periodes.js';

test('périodes : changements de mois, d’année et année bissextile', () => {
  assert.equal(decalerJour('2028-02-28', 1), '2028-02-29');
  assert.deepEqual(periode('jour', '2026-12-28'), ['2026-12-28', '2026-12-28']);
  assert.deepEqual(periode('hier', '2027-01-01'), ['2026-12-31', '2026-12-31']);
  assert.deepEqual(periode('semaine', '2026-03-03'), ['2026-02-25', '2026-03-03']);
  // La semaine commence le lundi, dimanche compris dans la semaine qui finit.
  assert.deepEqual(periode('cette-semaine', '2026-12-30'), ['2026-12-28', '2026-12-30']);
  assert.deepEqual(periode('cette-semaine', '2027-01-03'), ['2026-12-28', '2027-01-03']);
  assert.deepEqual(periode('cette-semaine', '2027-01-04'), ['2027-01-04', '2027-01-04']);
  assert.deepEqual(periode('semaine-derniere', '2027-01-04'), ['2026-12-28', '2027-01-03']);
  assert.deepEqual(periode('mois', '2026-12-28'), ['2026-12-01', '2026-12-28']);
  assert.deepEqual(periode('mois-dernier', '2027-01-15'), ['2026-12-01', '2026-12-31']);
  assert.deepEqual(periode('mois-dernier', '2028-03-31'), ['2028-02-01', '2028-02-29']);
  assert.deepEqual(periode('annee', '2026-12-28'), ['2026-01-01', '2026-12-28']);
  assert.throws(() => periode('libre', '2026-12-28'));
});
