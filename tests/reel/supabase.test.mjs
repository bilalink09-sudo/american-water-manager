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
  await page.goto(adresse);
  await page.getByLabel('Adresse e-mail').fill(email);
  await page.getByLabel('Mot de passe').fill(motDePasse);
  await cliquer(page, 'Se connecter');
  return page;
}

before(async () => {
  assert.ok(URL_API && CLE && EMAIL && SECRET, 'Variables manquantes');
  serveur = creerServeur({ fichiers: { 'config.json': JSON.stringify(CONFIG) } });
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

  // Vente à crédit depuis l'écran du vendeur, puis remboursement par le responsable.
  const nomClient = `Client essai ${Date.now()}`;
  await autre.goto(`${adresse}#/ventes`);
  await titre(autre, 'Ventes');
  await autre.getByLabel('Paquets', { exact: true }).fill('1');
  await autre.getByLabel('Type de vente').selectOption('credit');
  await cliquer(autre, 'Choisir un client');
  await cliquer(fenetre(autre).last(), 'Nouveau client');
  await autre.getByRole('dialog', { name: 'Nouveau client' }).getByLabel('Nom du client').fill(nomClient);
  await cliquer(autre.getByRole('dialog', { name: 'Nouveau client' }), 'Enregistrer');
  await autre.locator('main').getByText(nomClient).waitFor();
  await autre.getByLabel('Payé maintenant').fill('1500');
  await cliquer(autre, 'Vérifier la vente');
  await cliquer(fenetre(autre), 'Enregistrer la vente à crédit');
  assert.match((await autre.locator('.recu').innerText()).replaceAll('\u00a0', ' '), /Reste à payer\s+3 000 FC/);
  const [fiche] = await reussir(rpc(jeton, 'lister_clients', { p_recherche: nomClient }));
  assert.deepEqual(fiche.dettes, { CDF: '3000.00' });
  await refuser(rpc(jeton, 'enregistrer_depot', { p_name: 'Pirate', p_address: '', p_phone: '', p_legal: '', p_footer: '' }), 'acces_refuse');

  // Vraie coupure : vente gardée sur l'appareil, puis envoyée seule au retour du réseau.
  await cliquer(fenetre(autre), 'Fermer');
  await autre.waitForTimeout(3000); // copie des données sur l'appareil
  await autre.context().setOffline(true);
  await autre.reload();
  await titre(autre, 'Ventes');
  await autre.getByLabel('Paquets', { exact: true }).fill('1');
  await cliquer(autre, 'Vérifier la vente');
  await cliquer(fenetre(autre), 'Encaisser et enregistrer');
  await autre.locator('.recu').getByText('REÇU PROVISOIRE').waitFor();
  await cliquer(fenetre(autre), 'Fermer');
  await autre.context().setOffline(false);
  await autre.getByText('Enregistrée', { exact: true }).waitFor({ timeout: 30000 });
  assert.equal((await reussir(api('/rest/v1/sales?select=id&offline=eq.true', { jeton }))).length, 1);
  const refusee = { p_cle: uuid(), p_currency: 'CDF', p_items: [{ product_id: produit.id, packs: 1 }], p_expected_total: 1, p_customer_id: null, p_sold_at: new Date().toISOString() };
  assert.equal((await reussir(rpc(jeton, 'synchroniser_vente', refusee))).code, 'total_different');
  await reussir(rpc(admin, 'resoudre_vente_refusee', { p_cle: uuid(), p_id: refusee.p_cle, p_decision: 'dismissed', p_reason: 'Essai' }));
  assert.equal((await reussir(rpc(jeton, 'synchroniser_vente', refusee))).etat, 'ecartee');

  await rpc(admin, 'ouvrir_caisse', { p_currency: 'CDF' }); // peut déjà être ouverte
  const [credit] = await reussir(api(`/rest/v1/credits?select=id&customer_id=eq.${fiche.id}`, { jeton: admin }));
  const rembourser = (montant) => rpc(admin, 'enregistrer_remboursement', { p_cle: uuid(), p_credit_id: credit.id, p_currency: 'CDF', p_amount: montant });
  await refuser(rembourser(3001));
  await reussir(rembourser(3000));
  assert.deepEqual((await reussir(rpc(jeton, 'lister_clients', { p_client_id: fiche.id })))[0].dettes, {});
  // Commercial de terrain : deux paquets payés donnent deux bouteilles, pas une de plus.
  await refuser(rpc(jeton, 'definir_commercial', { p_customer_id: fiche.id, p_commercial: true }), 'acces_refuse');
  await reussir(rpc(admin, 'definir_commercial', { p_customer_id: fiche.id, p_commercial: true }));
  await reussir(rpc(admin, 'enregistrer_vente', { p_cle: uuid(), p_kind: 'cash', p_currency: 'CDF', p_customer_id: fiche.id, p_items: [{ product_id: produit.id, packs: 2 }], p_expected_total: 9000 }));
  const bonus = (bouteilles) => rpc(jeton, 'remettre_bonus', { p_cle: uuid(), p_customer_id: fiche.id, p_product_id: produit.id, p_bottles: bouteilles });
  await refuser(bonus(3), 'bonus_insuffisant');
  const remis = await reussir(bonus(2));
  await refuser(bonus(1), 'bonus_insuffisant');
  await refuser(api('/rest/v1/bonus_deliveries', { jeton, corps: { bottles: 1 } }));
  await refuser(rpc(jeton, 'annuler_bonus', { p_cle: uuid(), p_bonus_id: remis.id, p_reason: 'Essai' }), 'acces_refuse');
  await reussir(rpc(admin, 'annuler_bonus', { p_cle: uuid(), p_bonus_id: remis.id, p_reason: 'Essai' }));
  // Caisse du responsable clôturée : laissée ouverte, elle bloquerait un essai le lendemain.
  const moi = (await reussir(rpc(admin, 'ma_session'))).id;
  const [caisse] = await reussir(api(`/rest/v1/cash_accounts?select=balance::text,cash_sessions(id)&user_id=eq.${moi}&currency=eq.CDF&cash_sessions.status=eq.open`, { jeton: admin }));
  await reussir(rpc(admin, 'compter_caisse', { p_session_id: caisse.cash_sessions[0].id, p_counted: caisse.balance, p_notes: null }));
  await reussir(rpc(admin, 'valider_cloture', { p_cle: uuid(), p_session_id: caisse.cash_sessions[0].id, p_expected_theoretical: caisse.balance, p_float_left: 0, p_notes: null }));

  // Le vendeur compte sa caisse à l'écran, le responsable la valide ; dépense, change et contrôle.
  await autre.goto(`${adresse}#/caisse`);
  await autre.reload();
  await titre(autre, 'Caisse');
  await cliquer(autre, 'Compter pour clôturer');
  await fenetre(autre).getByLabel('Montant compté').fill('16500');
  await cliquer(fenetre(autre), 'Envoyer le comptage');
  await autre.getByText('En attente de validation').waitFor();
  await refuser(rpc(jeton, 'enregistrer_vente', { ...vente, p_cle: uuid() }), 'caisse_non_ouverte');
  await page.goto(`${adresse}#/caisse`);
  await titre(page, 'Caisse');
  await cliquer(page.locator('tr').filter({ hasText: vendeur.nom }), 'Valider');
  await cliquer(fenetre(page), 'Valider la clôture');
  await page.locator('main .message.succes').filter({ hasText: 'Clôture validée' }).waitFor();
  const principales = async () => Object.fromEntries((await reussir(api('/rest/v1/cash_accounts?select=id,currency,balance::text&user_id=is.null', { jeton: admin }))).map((c) => [c.currency, c]));
  const { CDF, USD } = await principales();
  const categorie = uuid();
  await reussir(rpc(admin, 'enregistrer_categorie_depense', { p_id: categorie, p_name: `Essai ${Date.now()}` }));
  await reussir(rpc(admin, 'enregistrer_depense', { p_cle: uuid(), p_account_id: CDF.id, p_category_id: categorie, p_label: 'Essai', p_currency: 'CDF', p_amount: 1000 }));
  assert.equal((await reussir(rpc(admin, 'resumer_depenses', { p_category_id: categorie })))[0].montant, '1000.00');
  await reussir(rpc(admin, 'enregistrer_change', { p_cle: uuid(), p_from_account: CDF.id, p_to_account: USD.id, p_from_currency: 'CDF', p_from_amount: 2800, p_rate: 2800 }));
  const apres = await principales();
  assert.deepEqual([CDF.balance - apres.CDF.balance, apres.USD.balance - USD.balance], [3800, 1]);
  const controle = { p_currency: 'CDF', p_expected_theoretical: apres.CDF.balance, p_counted: apres.CDF.balance };
  assert.equal((await reussir(rpc(admin, 'controler_caisse_principale', { ...controle, p_cle: uuid() }))).ecart, '0.00');
  await refuser(rpc(jeton, 'controler_caisse_principale', { ...controle, p_cle: uuid() }), 'acces_refuse');
  // Rapport à l'écran ; audit et correction fermés à un administrateur.
  await page.getByRole('link', { name: 'Rapports' }).click();
  await titre(page, 'Rapports');
  await page.locator('tr').filter({ hasText: vendeur.nom }).getByText('19\u00a0500\u00a0FC').waitFor();
  const jour = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Kinshasa' }).format(new Date());
  await refuser(rpc(jeton, 'rapport_activite', { p_du: jour, p_au: jour }), 'acces_refuse');
  await refuser(rpc(admin, 'corriger_caisse_principale', { p_cle: uuid(), p_control_id: uuid(), p_reason: 'essai' }), 'acces_refuse');
  assert.deepEqual(await reussir(api('/rest/v1/audit_logs?select=id&limit=1', { jeton: admin })), []);
  await page.getByRole('link', { name: 'Utilisateurs' }).click();
  await titre(page, 'Utilisateurs');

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
