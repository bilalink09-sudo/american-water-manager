// Essai manuel sur un VRAI projet Supabase de test. Crée des données fictives
// qui restent dans l'historique : ne jamais le lancer sur la production.
// Variables : AWM_SUPABASE_URL, AWM_SUPABASE_CLE_PUBLIQUE, AWM_ESSAI_EMAIL,
// AWM_ESSAI_MOT_DE_PASSE (compte au rôle « Administrateur »).
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { randomUUID as uuid } from 'node:crypto';
import { BASE, creerServeur } from '../../scripts/serveur.mjs';

const { chromium } = createRequire(import.meta.url)('playwright');
const { AWM_SUPABASE_URL: URL_API, AWM_SUPABASE_CLE_PUBLIQUE: CLE, AWM_ESSAI_EMAIL: EMAIL, AWM_ESSAI_MOT_DE_PASSE: SECRET, HTTPS_PROXY } = process.env;
const CONFIG = { environnement: 'test', supabaseUrl: URL_API, supabaseClePublique: CLE };
const vendeur = { nom: `Vendeur essai ${Date.now()}`, email: `vendeur.${Date.now()}@example.com`, choisi: `Choisi-${uuid()}7` };

let serveur, navigateur, adresse, admin, produit;
const cliquer = (zone, nom) => zone.getByRole('button', { name: nom, exact: true }).click();
const fenetre = (page) => page.locator('dialog[open]');
const titre = (page, nom) => page.getByRole('heading', { level: 1, name: nom }).waitFor();

async function api(chemin, { jeton, corps, methode = corps ? 'POST' : 'GET' } = {}) {
  const r = await fetch(URL_API + chemin, { method: methode, body: corps && JSON.stringify(corps),
    headers: { apikey: CLE, 'content-type': 'application/json', ...(jeton && { authorization: `Bearer ${jeton}` }) } });
  const texte = await r.text();
  return { statut: r.status, corps: texte ? JSON.parse(texte) : null };
}
const connexion = (email, password) => api('/auth/v1/token?grant_type=password', { corps: { email, password } });
const rpc = (jeton, nom, corps = {}) => api(`/rest/v1/rpc/${nom}`, { jeton, corps });
const reussir = async (promesse) => { const r = await promesse; assert.ok(r.statut < 300, JSON.stringify(r)); return r.corps; };
const refuser = async (promesse, code) => { const r = await promesse; assert.ok(r.statut >= 400, JSON.stringify(r)); if (code) assert.equal(r.corps.details, code); };

async function ouvrir(email, motDePasse) {
  const contexte = await navigateur.newContext({ viewport: { width: 1366, height: 768 } });
  const page = await contexte.newPage();
  page.setDefaultTimeout(15000);
  await page.route('**/config.json', (r) => r.fulfill({ json: CONFIG }));
  await page.goto(adresse);
  await page.getByLabel('Adresse e-mail').fill(email);
  await page.getByLabel('Mot de passe').fill(motDePasse);
  await cliquer(page, 'Se connecter');
  return page;
}

before(async () => {
  assert.ok(URL_API && CLE && EMAIL && SECRET, 'Variables manquantes');
  serveur = creerServeur();
  await new Promise((ok) => serveur.listen(0, '127.0.0.1', ok));
  adresse = `http://127.0.0.1:${serveur.address().port}${BASE}`;
  navigateur = await chromium.launch(HTTPS_PROXY ? { proxy: { server: HTTPS_PROXY, bypass: '127.0.0.1' } } : {});
  admin = (await reussir(connexion(EMAIL, SECRET))).access_token;
  [produit] = await reussir(api('/rest/v1/products?select=id&order=created_at&limit=1', { jeton: admin }));
});
after(async () => { await navigateur?.close(); serveur?.close(); });

test('vraie connexion, compte créé, mot de passe provisoire, vente et réinitialisation', async () => {
  const page = await ouvrir(EMAIL, SECRET);
  await titre(page, 'Tableau de bord');
  await reussir(rpc(admin, 'enregistrer_approvisionnement', { p_cle: uuid(), p_items: [{ product_id: produit.id, packs: 5 }] }));

  await page.getByRole('link', { name: 'Utilisateurs' }).click();
  await cliquer(page, 'Nouvel utilisateur');
  await fenetre(page).getByLabel('Nom complet').fill(vendeur.nom);
  await fenetre(page).getByLabel('Adresse e-mail').fill(vendeur.email);
  await cliquer(fenetre(page), 'Créer le compte');
  const provisoire = await page.locator('.secret').innerText();
  await cliquer(page, 'C’est noté');

  // Avant le changement, le jeton est valide mais la base refuse tout.
  let session = await reussir(connexion(vendeur.email, provisoire));
  assert.deepEqual(await reussir(api('/rest/v1/products?select=id', { jeton: session.access_token })), []);
  await refuser(rpc(session.access_token, 'ouvrir_caisse', { p_currency: 'CDF' }), 'acces_refuse');
  await refuser(rpc(session.access_token, 'confirmer_mot_de_passe'), 'mot_de_passe_inchange');

  const autre = await ouvrir(vendeur.email, provisoire);
  await titre(autre, 'Choisissez votre mot de passe');
  await autre.getByLabel('Nouveau mot de passe', { exact: true }).fill(vendeur.choisi);
  await autre.getByLabel('Confirmer').fill(vendeur.choisi);
  await cliquer(autre, 'Enregistrer mon mot de passe');
  await titre(autre, 'Tableau de bord');

  // Droits réels du vendeur, sans passer par l'écran.
  session = await reussir(connexion(vendeur.email, vendeur.choisi));
  const jeton = session.access_token;
  for (const t of ['purchases', 'suppliers', 'expenses', 'stock_movements', 'audit_logs']) {
    assert.deepEqual(await reussir(api(`/rest/v1/${t}?select=*`, { jeton })), [], t);
  }
  await refuser(api('/rest/v1/products', { jeton, corps: { name: 'Pirate', bottles_per_pack: 1 } }));
  await refuser(api(`/rest/v1/stock_balances?product_id=eq.${produit.id}`, { jeton, corps: { bottles: 9999 }, methode: 'PATCH' }));
  await refuser(rpc(jeton, 'ajuster_stock', { p_cle: uuid(), p_product_id: produit.id, p_type: 'loss', p_delta: -1, p_reason: 'essai' }), 'acces_refuse');
  assert.equal((await api('/functions/v1/comptes', { jeton, corps: { action: 'creer', nom: 'Pirate', email: 'pirate@example.com', role: 'admin' } })).statut, 403);

  // Dix ventes identiques envoyées en même temps : une seule est comptée.
  await reussir(rpc(jeton, 'ouvrir_caisse', { p_currency: 'CDF' }));
  const vente = { p_cle: uuid(), p_kind: 'cash', p_currency: 'CDF', p_items: [{ product_id: produit.id, packs: 2, bottles: 3 }], p_expected_total: 10500 };
  const recus = await Promise.all(Array.from({ length: 10 }, () => reussir(rpc(jeton, 'enregistrer_vente', vente))));
  assert.equal(new Set(recus.map((r) => r.recu)).size, 1);
  await refuser(rpc(jeton, 'enregistrer_vente', { ...vente, p_cle: uuid(), p_expected_total: 1 }), 'total_different');
  assert.deepEqual((await reussir(api('/rest/v1/cash_accounts?select=balance::text', { jeton }))), [{ balance: '10500.00' }]);

  // Réinitialisation pendant que le vendeur est connecté.
  await cliquer(page.locator('tr').filter({ hasText: vendeur.nom }), 'Mot de passe');
  await cliquer(fenetre(page), 'Créer un mot de passe provisoire');
  await page.locator('.secret').waitFor();
  await cliquer(page, 'C’est noté');
  assert.deepEqual(await reussir(api('/rest/v1/products?select=id', { jeton })), []);
  const renouvellement = await api('/auth/v1/token?grant_type=refresh_token', { corps: { refresh_token: session.refresh_token } });
  console.log(`# session ouverte après réinitialisation : renouvellement ${renouvellement.statut}`);
  assert.ok(renouvellement.statut >= 400, 'la session aurait dû être fermée');
  await refuser(connexion(vendeur.email, vendeur.choisi));

  await cliquer(page.locator('tr').filter({ hasText: vendeur.nom }), 'Désactiver');
  await cliquer(fenetre(page), 'Désactiver');
  await page.getByText('Compte désactivé').waitFor();
  assert.deepEqual(await reussir(rpc(admin, 'controler_coherence')), []);
});

test('un administrateur ne crée pas d’administrateur', async () => {
  for (const role of ['admin', 'super_admin']) {
    const r = await api('/functions/v1/comptes', { jeton: admin, corps: { action: 'creer', nom: 'Refusé', email: `refuse.${Date.now()}@example.com`, role } });
    assert.equal(r.statut, 403);
  }
});
