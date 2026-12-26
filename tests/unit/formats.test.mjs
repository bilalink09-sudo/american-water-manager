import test from 'node:test';
import assert from 'node:assert/strict';
import { formaterDate, formaterMontant, formaterStock, lireDateHeure, lireMontant, lireQuantite } from '../../app/js/core/formats.js';

const simple = (texte) => texte.replaceAll('\u00a0', ' ');

test('montants en FC et en USD', () => {
  assert.equal(simple(formaterMontant('10500', 'CDF')), '10 500 FC');
  assert.equal(simple(formaterMontant('10500.00', 'CDF')), '10 500 FC');
  assert.equal(simple(formaterMontant('-1234567.5', 'USD')), '-1 234 567,50 USD');
  assert.equal(simple(formaterMontant('0', 'USD')), '0,00 USD');
});

test('un très grand montant reste exact', () => {
  assert.equal(simple(formaterMontant('9007199254740993', 'CDF')), '9 007 199 254 740 993 FC');
});

test('refuse nombre JavaScript, devise inconnue et décimales en trop', () => {
  assert.throws(() => formaterMontant(10500, 'CDF'), TypeError);
  assert.throws(() => formaterMontant('10,5', 'USD'), TypeError);
  assert.throws(() => formaterMontant('10', 'EUR'), RangeError);
  assert.throws(() => formaterMontant('10.5', 'CDF'), RangeError);
  assert.throws(() => formaterMontant('10.505', 'USD'), RangeError);
});

test('stock en paquets et bouteilles', () => {
  assert.equal(formaterStock(125), '10 paquets et 5 bouteilles');
  assert.equal(formaterStock(600), '50 paquets');
  assert.equal(formaterStock(13), '1 paquet et 1 bouteille');
  assert.equal(formaterStock(5), '5 bouteilles');
  assert.equal(formaterStock(0), '0 bouteille');
  assert.throws(() => formaterStock(-1), RangeError);
  assert.throws(() => formaterStock(1.5), RangeError);
});

test('les dates sont affichées à l’heure de Kinshasa (UTC+1)', () => {
  assert.match(formaterDate('2026-12-31T23:30:00Z'), /01\/01\/2027.*00:30/);
});

test('saisie des montants et quantités', () => {
  assert.equal(lireMontant('10 500', 'CDF'), '10500');
  assert.equal(lireMontant('12,5', 'USD'), '12.5');
  for (const [v, d] of [['12,5', 'CDF'], ['0', 'CDF'], ['', 'USD'], ['-5', 'USD'], ['1.234', 'USD'], ['1e5', 'CDF'], ['abc', 'CDF']]) {
    assert.throws(() => lireMontant(v, d), /Montant invalide/, v);
  }
  assert.equal(lireQuantite(' 1 200 '), 1200);
  assert.equal(lireQuantite(''), 0);
  for (const v of ['1,5', '-1', 'x', '12345678']) assert.throws(() => lireQuantite(v), /Quantité/);
  assert.equal(new Date(lireDateHeure('2026-12-27T00:30')).toISOString(), '2026-12-26T23:30:00.000Z');
  assert.equal(lireDateHeure(''), null);
});
