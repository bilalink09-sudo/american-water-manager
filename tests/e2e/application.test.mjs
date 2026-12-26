import test, { after, before, describe } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { randomUUID as uuid } from 'node:crypto';
import { BASE, creerServeur } from '../../scripts/serveur.mjs';
import { creerSupabaseLocal, MOT_DE_PASSE, URL_SUPABASE } from '../outils/supabase-local.mjs';

// `require` permet d'utiliser aussi un Playwright installé hors du projet.
const { chromium } = createRequire(import.meta.url)('playwright');
const CONFIG = { environnement: 'test', supabaseUrl: URL_SUPABASE, supabaseClePublique: 'sb_publishable_exemple' };
let supabase, base, serveur, navigateur, adresse;

before(async () => {
  serveur = creerServeur();
  await new Promise((ok) => serveur.listen(0, '127.0.0.1', ok));
  adresse = `http://127.0.0.1:${serveur.address().port}${BASE}`;
  [supabase, navigateur] = await Promise.all([creerSupabaseLocal(), chromium.launch()]);
  ({ base } = supabase);
  const { admin, vendeur } = base;
  // Un nom piégé vérifie que les données ne deviennent jamais du HTML.
  await base.sql(`update public.profiles set full_name = '<img src=x onerror=alert(1)>' where id = $1`, [base.vendeur2.id]);
  await admin.rpc('enregistrer_approvisionnement', { p_cle: uuid(), p_items: [{ product_id: base.produit, packs: 11 }] });
  const vendre = (v, plus) => v.rpc('enregistrer_vente', { p_cle: uuid(), p_kind: 'cash', p_currency: 'CDF',
    p_items: [{ product_id: base.produit, bottles: 7 }], p_expected_total: 3500, ...plus });
  await vendeur.rpc('ouvrir_caisse', { p_currency: 'CDF' });
  await vendre(vendeur);
  await base.vendeur2.rpc('ouvrir_caisse', { p_currency: 'CDF' });
  const client = uuid();
  await admin.rpc('enregistrer_client', { p_id: client, p_name: 'Client' });
  await vendre(base.vendeur2, { p_kind: 'credit', p_customer_id: client, p_paid: 1000, p_items: [{ product_id: base.produit, packs: 1 }], p_expected_total: 4500 });
});
after(async () => {
  await navigateur?.close();
  serveur?.close();
  await supabase?.fermer();
});

async function ouvrir({ config = CONFIG, taille = { width: 1366, height: 768 }, chemin = '' } = {}) {
  const contexte = await navigateur.newContext({ viewport: taille });
  const page = await contexte.newPage();
  page.setDefaultTimeout(8000);
  const erreurs = [];
  page.on('pageerror', (e) => erreurs.push(e.message));
  page.on('console', (m) => /Content Security Policy/.test(m.text()) && erreurs.push(m.text()));
  await page.route('**/config.json', (r) => (config ? r.fulfill({ json: config }) : r.fulfill({ status: 404, body: '' })));
  await page.route(`${URL_SUPABASE}/**`, supabase.repondre);
  await page.goto(adresse + chemin);
  return { page, erreurs, fermer: () => contexte.close() };
}

async function connecter(page, utilisateur, motDePasse = MOT_DE_PASSE) {
  await page.getByLabel('Adresse e-mail').fill(await supabase.email(utilisateur));
  await page.getByLabel('Mot de passe').fill(motDePasse);
  await page.getByRole('button', { name: 'Se connecter' }).click();
}
const titre = (page, texte) => page.getByRole('heading', { level: 1, name: texte }).waitFor();
const carte = (page, nom) => page.locator('section.carte').filter({ has: page.getByRole('heading', { name: nom, exact: true }) })
  .innerText().then((t) => t.replaceAll('\u00a0', ' '));
const menu = (page) => page.locator('nav li').allInnerTexts().then((l) => l.map((t) => t.split('\n')[0]));

describe('application', { concurrency: false }, () => {
  test('responsable : connexion auditée, menu complet et chiffres exacts', async () => {
    const { page, erreurs, fermer } = await ouvrir();
    await connecter(page, base.admin);
    await titre(page, 'Tableau de bord');
    assert.ok((await menu(page)).includes('Dépenses'));
    assert.ok(!(await menu(page)).includes('Journal d’audit'));
    assert.match(await carte(page, 'Stock disponible'), /9 paquets et 5 bouteilles[^]*113 bouteilles/);
    assert.match(await carte(page, 'Ventes du jour'), /8 000 FC[^]*2 ventes/);
    assert.match(await carte(page, 'Encaissements du jour'), /4 500 FC/);
    assert.match(await carte(page, 'Crédits en cours'), /3 500 FC[^]*1 crédit/);
    assert.match(await carte(page, 'Dernières opérations'), /V-\d{4}-000001/);
    assert.equal(await page.locator('main img').count(), 0); // le nom piégé reste du texte
    assert.deepEqual(erreurs, []);
    const [{ n }] = await base.sql("select count(*) n from public.audit_logs where action = 'connexion' and user_id = $1", [base.admin.id]);
    assert.equal(n, 1);
    await fermer();
  });

  test('vendeur : menu réduit, ses chiffres seulement, page interdite refusée', async () => {
    const { page, fermer } = await ouvrir();
    await connecter(page, base.vendeur);
    await titre(page, 'Tableau de bord');
    assert.deepEqual(await menu(page), ['Tableau de bord', 'Ventes', 'Clients et crédits', 'Stock', 'Caisse', 'Mon compte']);
    assert.match(await carte(page, 'Mes ventes du jour'), /3 500 FC[^]*1 vente/);
    assert.equal(await page.getByRole('heading', { name: 'Dépenses du jour' }).count(), 0);
    await page.goto(`${adresse}#/audit`);
    await page.getByText('ne vous est pas accessible').waitFor();
    await fermer();
  });

  test('en production, les modules à venir et le bandeau de test sont absents', async () => {
    const { page, fermer } = await ouvrir({ config: { ...CONFIG, environnement: 'production' } });
    await connecter(page, base.vendeur);
    await titre(page, 'Tableau de bord');
    assert.deepEqual(await menu(page), ['Tableau de bord', 'Mon compte']);
    assert.equal(await page.locator('.bandeau-test').count(), 0);
    await fermer();
  });

  test('session conservée au rechargement, effacée à la déconnexion', async () => {
    const { page, fermer } = await ouvrir({ chemin: '#/mon-compte' });
    await connecter(page, base.vendeur);
    await titre(page, 'Mon compte');
    await page.reload();
    await titre(page, 'Mon compte');
    await page.getByRole('button', { name: 'Déconnexion' }).click();
    await page.getByRole('button', { name: 'Se connecter' }).waitFor();
    assert.equal(await page.evaluate(() => JSON.stringify(localStorage).includes('access_token')), false);
    await page.reload();
    await page.getByRole('button', { name: 'Se connecter' }).waitFor();
    await fermer();
  });

  test('refus : mauvais mot de passe, compte sans profil, compte désactivé', async () => {
    const { page, fermer } = await ouvrir();
    await connecter(page, base.vendeur, 'mauvais');
    await page.getByText('Adresse e-mail ou mot de passe incorrect.').waitFor();
    await connecter(page, base.utilisateur(await base.connexion()));
    await page.getByText('Aucun accès n’est associé').waitFor();
    const ancien = await base.creer('seller');
    await connecter(page, ancien);
    await titre(page, 'Tableau de bord');
    // Désactivé pendant qu'il travaille : écarté dès la page suivante.
    await base.superAdmin.rpc('modifier_compte', { p_user_id: ancien.id, p_full_name: 'Ancien', p_role: 'seller', p_active: false });
    await page.getByRole('link', { name: 'Mon compte' }).click();
    await titre(page, 'Mon compte');
    await page.getByRole('link', { name: 'Tableau de bord' }).click();
    await page.getByText('Votre compte est désactivé').waitFor();
    await fermer();
  });

  test('changement de mot de passe : ancien exigé, règles expliquées', async () => {
    const { page, fermer } = await ouvrir({ chemin: '#/mon-compte' });
    const compte = await base.creer('seller');
    await connecter(page, compte);
    await titre(page, 'Mon compte');
    const changer = async (ancien, nouveau, confirmation = nouveau) => {
      await page.getByLabel('Mot de passe actuel').fill(ancien);
      await page.getByLabel('Nouveau mot de passe', { exact: true }).fill(nouveau);
      await page.getByLabel('Confirmer le nouveau').fill(confirmation);
      await page.getByRole('button', { name: 'Changer le mot de passe' }).click();
    };
    await changer(MOT_DE_PASSE, 'nouveaupasse2', 'autrepasse22');
    await page.getByText('sont différents').waitFor();
    await changer('mauvais', 'nouveaupasse2');
    await page.getByText('Le mot de passe actuel est incorrect.').waitFor();
    await changer(MOT_DE_PASSE, 'sanschiffres');
    await page.getByText('Mot de passe trop simple').waitFor();
    await changer(MOT_DE_PASSE, 'nouveaupasse2');
    await page.getByText('Mot de passe modifié.').waitFor();
    await page.getByRole('button', { name: 'Déconnexion' }).click();
    await connecter(page, compte, 'nouveaupasse2');
    await titre(page, 'Mon compte');
    await fermer();
  });

  test('coupure réseau : message clair, puis reprise', async () => {
    const { page, fermer } = await ouvrir({ chemin: '#/mon-compte' });
    await connecter(page, base.vendeur);
    await titre(page, 'Mon compte');
    supabase.etat.horsLigne = true;
    try {
      await page.getByRole('link', { name: 'Tableau de bord' }).click();
      await page.getByText('Serveur injoignable').waitFor();
    } finally {
      supabase.etat.horsLigne = false;
    }
    await page.getByRole('button', { name: 'Réessayer' }).click();
    await titre(page, 'Tableau de bord');
    await fermer();
  });

  test('configuration absente ou dangereuse : l’application s’arrête', async () => {
    for (const [config, attendu] of [[null, 'non configurée'], [{ ...CONFIG, supabaseClePublique: 'sb_' + 'secret_valeur' }, 'Clé Supabase refusée']]) {
      const { page, fermer } = await ouvrir({ config });
      await page.getByText(attendu).waitFor();
      await fermer();
    }
  });

  test('la CSP bloque une connexion vers un autre serveur', async () => {
    const { page, fermer } = await ouvrir();
    await page.route('https://exemple.com/**', (r) => r.fulfill({ body: 'x', headers: { 'access-control-allow-origin': '*' } }));
    assert.equal(await page.evaluate(() => fetch('https://exemple.com/').then(() => 'passé', () => 'bloqué')), 'bloqué');
    await fermer();
  });

  test('téléphone, tablette, ordinateur : pas de défilement horizontal, menu utilisable', async () => {
    for (const [width, height] of [[320, 568], [390, 844], [768, 1024], [1366, 768]]) {
      const { page, fermer } = await ouvrir({ taille: { width, height } });
      const deborde = () => page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
      assert.equal(await deborde(), false, `connexion ${width}px`);
      await connecter(page, base.admin);
      await titre(page, 'Tableau de bord');
      assert.equal(await deborde(), false, `tableau de bord ${width}px`);
      if (process.env.AWM_CAPTURES) await page.screenshot({ path: `${process.env.AWM_CAPTURES}/tableau-${width}.png`, fullPage: true });
      if (width < 960) await page.getByRole('button', { name: 'Menu' }).click();
      await page.getByRole('link', { name: 'Mon compte' }).click();
      await titre(page, 'Mon compte');
      assert.equal(await page.locator('nav').isVisible(), width >= 960);
      await fermer();
    }
  });
});
