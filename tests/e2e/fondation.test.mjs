import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { BASE, creerServeur } from '../../scripts/serveur.mjs';

// `require` permet d'utiliser aussi un Playwright installé hors du projet.
const { chromium } = createRequire(import.meta.url)('playwright');
const CONFIG = {
  environnement: 'test',
  supabaseUrl: 'https://abcdefghij.supabase.co',
  supabaseClePublique: 'sb_publishable_exemple',
};
let serveur, navigateur, adresse;

before(async () => {
  serveur = creerServeur();
  await new Promise((ok) => serveur.listen(0, '127.0.0.1', ok));
  adresse = `http://127.0.0.1:${serveur.address().port}${BASE}`;
  navigateur = await chromium.launch();
});
after(async () => {
  await navigateur?.close();
  serveur?.close();
});

/** Ouvre l'application avec une configuration et un Supabase simulés. */
async function ouvrir({ config, sante = 200, taille }) {
  const page = await navigateur.newPage({ viewport: taille });
  const erreurs = [];
  page.on('pageerror', (e) => erreurs.push(e.message));
  page.on('console', (m) => /Content Security Policy/.test(m.text()) && erreurs.push(m.text()));
  await page.route('**/config.json', (r) => (config
    ? r.fulfill({ json: config }) : r.fulfill({ status: 404, body: '' })));
  await page.route('https://*.supabase.co/**', (r) => (sante
    ? r.fulfill({ status: sante, json: {}, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' } })
    : r.abort()));
  await page.goto(adresse);
  await page.waitForSelector('#etat[data-etat]');
  return { page, erreurs, etat: await page.textContent('#etat') };
}

test('démarre dans un sous-dossier, sans violation de la CSP', async () => {
  const { page, erreurs, etat } = await ouvrir({ config: CONFIG });
  assert.match(etat, /Connexion au serveur établie/);
  assert.ok(await page.isVisible('#environnement'));
  assert.equal(await page.evaluate(() => typeof globalThis.supabase.createClient), 'function');
  // Le client Supabase embarqué se construit réellement sous cette CSP.
  assert.equal(await page.evaluate(async (c) => {
    const { creerClient } = await import(new URL('js/core/supabase.js', document.baseURI).href);
    return typeof creerClient(c).auth.signInWithPassword;
  }, CONFIG), 'function');
  assert.deepEqual(erreurs, []);
  await page.close();
});

test('la CSP bloque une connexion vers un autre serveur', async () => {
  const { page } = await ouvrir({ config: CONFIG });
  await page.route('https://exemple.com/**', (r) => r.fulfill({ body: 'x', headers: { 'access-control-allow-origin': '*' } }));
  assert.equal(await page.evaluate(() => fetch('https://exemple.com/').then(() => 'passé', () => 'bloqué')), 'bloqué');
  await page.close();
});

test('signale une configuration absente, une clé secrète et un serveur injoignable', async () => {
  const cas = [
    [{}, /non configurée/],
    [{ config: { ...CONFIG, supabaseClePublique: 'sb_' + 'secret_valeur' } }, /Clé Supabase refusée/],
    [{ config: CONFIG, sante: 0 }, /ne répond pas/],
    [{ config: CONFIG, sante: 401 }, /ne répond pas/],
  ];
  for (const [options, attendu] of cas) {
    const { page, etat } = await ouvrir(options);
    assert.match(etat, attendu);
    await page.close();
  }
});

test('aucun défilement horizontal sur téléphone, tablette et ordinateur', async () => {
  for (const [width, height] of [[320, 568], [768, 1024], [1366, 768]]) {
    const { page } = await ouvrir({ config: CONFIG, taille: { width, height } });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${width}px`);
    await page.close();
  }
});
