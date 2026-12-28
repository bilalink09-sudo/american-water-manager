import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { genererSw } from '../../scripts/version-app.mjs';
import { repere } from '../../app/js/core/formats.js';
import { heureCorrigee, retenirHeure } from '../../app/js/offline/horloge.js';

test('app/sw.js liste exactement les fichiers actuels (sinon : npm run version-app)', async () => {
  const { actuel, attendu, fichiers } = await genererSw();
  assert.ok(actuel === attendu, 'app/sw.js n’est pas à jour : lancez « npm run version-app ».');
  for (const f of ['index.html', 'js/main.js', 'js/modules/ventes.js', 'manifest.webmanifest']) assert.ok(fichiers.includes(f), f);
  assert.ok(!fichiers.some((f) => f.startsWith('config')));
});

test('manifeste : chemins relatifs et icônes présentes', async () => {
  const app = new URL('../../app/', import.meta.url);
  const m = JSON.parse(await readFile(new URL('manifest.webmanifest', app), 'utf8'));
  assert.deepEqual([m.start_url, m.scope, m.display], ['./', './', 'standalone']);
  for (const { src, sizes } of m.icons) {
    const png = await readFile(new URL(src, app));
    assert.equal(`${png.readUInt32BE(16)}x${png.readUInt32BE(20)}`, sizes);
  }
});

test('heure des ventes différées corrigée selon le serveur, sauf écart de transmission', () => {
  const memoire = new Map();
  globalThis.localStorage = { getItem: (k) => memoire.get(k) ?? null, setItem: (k, v) => memoire.set(k, v) };
  const ecart = () => Math.round((heureCorrigee() - Date.now()) / 1000);
  assert.equal(ecart(), 0);
  retenirHeure(new Date(Date.now() + 7200e3).toISOString());
  assert.equal(ecart(), 7200);
  retenirHeure(undefined); // réponse sans heure : la correction connue est gardée
  assert.equal(ecart(), 7200);
  retenirHeure(new Date(Date.now() + 5e3).toISOString());
  assert.equal(ecart(), 0);
  delete globalThis.localStorage;
});

test('repère d’une vente provisoire', () => assert.equal(repere('3f2a91bc-0000-4000-8000-000000000000'), '3F2A91BC'));
