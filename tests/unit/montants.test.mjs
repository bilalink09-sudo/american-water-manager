import test from 'node:test';
import assert from 'node:assert/strict';
import { additionner, comparer, convertir, multiplier, soustraire } from '../../app/js/core/montants.js';
import { jourKinshasa, lireMontant, lireTaux } from '../../app/js/core/formats.js';

test('calculs exacts, sans virgule flottante', () => {
  assert.equal(additionner(['0.10', '0.20']), '0.30');
  assert.equal(additionner([]), '0.00');
  assert.equal(additionner([multiplier('4500.00', 2), multiplier('500.00', 3)]), '10500.00');
  assert.equal(multiplier('1.15', 3), '3.45');
  assert.equal(multiplier('99999999999.99', 1000), '99999999999990.00');
  assert.equal(soustraire('20000', '5000.5'), '14999.50');
  assert.equal(soustraire('1', '1.05'), '-0.05');
  assert.ok(comparer('9.90', '10') < 0 && comparer('10', '10.00') === 0 && comparer('10.01', '10') > 0);
});

test('un montant déjà converti en nombre est refusé', () => {
  for (const m of [4500, '4 500', '1e3', '-1', '1.234', null, undefined, '']) assert.throws(() => additionner([m]), TypeError);
});

test('la journée change à minuit à Kinshasa, pas en UTC', () => {
  assert.equal(jourKinshasa(new Date('2026-12-26T22:59:00Z')), '2026-12-26');
  assert.equal(jourKinshasa(new Date('2026-12-26T23:00:00Z')), '2026-12-27');
});

test('aperçu du change, arrondi comme le serveur', () => {
  assert.equal(convertir('28000', 'CDF', '2800'), '10.00');
  assert.equal(convertir('4.50', 'USD', '2750.5'), '12377.00');
  assert.equal(convertir('1', 'USD', '0.5'), '1.00');
  assert.equal(convertir('1000', 'CDF', '2800.123456'), '0.36');
});

test('zéro accepté seulement pour un comptage ; taux contrôlé', () => {
  assert.throws(() => lireMontant('0', 'CDF'));
  assert.equal(lireMontant('0', 'CDF', { zero: true }), '0');
  assert.throws(() => lireMontant('', 'CDF', { zero: true }));
  assert.equal(lireTaux('2 850,5'), '2850.5');
  for (const t of ['0', '', '-1', '1.1234567', 'abc']) assert.throws(() => lireTaux(t));
});
