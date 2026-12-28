// Coupures de réseau avec l'application installée : consultation, vente, envoi, refus, mise à jour.
import test, { after, before, describe } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID as uuid } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { normaliser, preparer } from '../outils/navigateur.mjs';

let essai, base, admin, vendeur, vendeur2, titre, carte;
const DE_CET_APPAREIL = 'Ventes hors connexion de cet appareil';
const cliquer = (zone, nom) => zone.getByRole('button', { name: nom, exact: true }).click();
const succes = (page, texte) => page.locator('main .message.succes').filter({ hasText: texte }).waitFor();
const dialogue = async (page, nom) => { const d = page.getByRole('dialog', { name: nom }); await d.waitFor(); return d; };
const texte = async (zone) => normaliser(await zone.innerText());
const capture = (page, nom) => process.env.AWM_CAPTURES && page.screenshot({ path: `${process.env.AWM_CAPTURES}/h-${nom}.png`, fullPage: true });
const nombre = async () => (await base.sql('select count(*)::int n from public.sales'))[0].n;
const bandeau = (page, attendu) => page.locator('.synchro').filter({ hasText: attendu }).waitFor();

before(async () => {
  essai = await preparer();
  ({ base, titre, carte } = essai);
  ({ admin, vendeur, vendeur2 } = base);
  await admin.rpc('enregistrer_approvisionnement', { p_cle: uuid(), p_items: [{ product_id: base.produit, packs: 10 }] });
  for (const u of [vendeur, vendeur2]) await u.rpc('ouvrir_caisse', { p_currency: 'CDF' });
});
after(() => essai?.fermer());

/** Ouvre l'application installée et attend que tout soit copié sur l'appareil. */
async function entrer(utilisateur, options = {}) {
  essai.supabase.etat.horsLigne = false; // un échec précédent ne doit pas gêner ce test
  essai.site.coupe = false;
  const o = await essai.ouvrir({ installee: true, ...options });
  await essai.connecter(o.page, utilisateur);
  await titre(o.page, 'Tableau de bord');
  await prete(o.page);
  return o;
}
async function prete(page) {
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => {}));
  for (let i = 0; i < 60; i += 1) {
    const pret = await page.evaluate(() => new Promise((ok) => {
      const r = indexedDB.open('awm-abcdefghij');
      r.onsuccess = () => {
        const q = r.result.transaction('lectures').objectStore('lectures').getAllKeys();
        q.onsuccess = () => {
          r.result.close();
          ok(Boolean(navigator.serviceWorker.controller) && [['products', 2], ['price_history', 4], ['cash_accounts', 1], ['depot', 1]]
            .every(([t, n]) => q.result.filter((k) => k.includes(` ${t}?`)).length >= n));
        };
      };
    }));
    if (pret) return;
    await new Promise((ok) => setTimeout(ok, 100));
  }
  throw new Error('Copie hors connexion incomplète.');
}
async function couper({ contexte }) {
  essai.supabase.etat.horsLigne = true;
  essai.site.coupe = true;
  await contexte.setOffline(true);
}
async function retablir({ contexte }) {
  essai.supabase.etat.horsLigne = false;
  essai.site.coupe = false;
  await contexte.setOffline(false);
}
async function aller(page, nom, attendu = nom) {
  const menu = page.getByRole('button', { name: 'Menu' });
  if (await menu.isVisible()) await menu.click();
  await page.getByRole('link', { name: nom, exact: true }).click();
  await titre(page, attendu);
}
async function vendre(page, paquets, bouteilles = 0, bouton = 'Encaisser et enregistrer') {
  await page.getByLabel('Paquets', { exact: true }).fill(String(paquets || ''));
  await page.getByLabel('Bouteilles', { exact: true }).fill(String(bouteilles || ''));
  await cliquer(page, 'Vérifier la vente');
  await cliquer(await dialogue(page, 'Confirmer la vente'), bouton);
  const d = await dialogue(page, 'Reçu');
  await d.locator('.recu').waitFor();
  const contenu = await texte(d.locator('.recu'));
  await cliquer(d, 'Fermer');
  return contenu;
}

describe('hors connexion', { concurrency: false }, () => {
  test('coupure, redémarrage sans réseau, vente provisoire, puis envoi automatique', async () => {
    const o = await entrer(vendeur);
    const { page, erreurs } = o;
    await couper(o);
    await page.reload(); // l'application démarre sans aucun réseau
    await titre(page, 'Tableau de bord');
    await bandeau(page, /Hors connexion\. Données du \d\d\/\d\d\/\d{4}/);
    await aller(page, 'Ventes');
    await page.getByText('Votre caisse FC est ouverte').waitFor();
    const avant = await nombre();
    const recu = await vendre(page, 2, 3);
    assert.match(recu, /REÇU PROVISOIRE\s+Repère [0-9A-F]{8}\s+EN ATTENTE\s+Vente non encore validée par le serveur[^]*Total\s+10 500 FC/);
    assert.doesNotMatch(recu, /V-\d{4}-/);
    await bandeau(page, '1 vente en attente');
    assert.match(await carte(page, DE_CET_APPAREIL), /2 paquets, 3 bouteilles\s+10 500 FC\s+En attente d’envoi/);
    assert.match(await texte(page.locator('fieldset .aide').first()), /En stock : 7 paquets et 9 bouteilles/);
    assert.equal(await nombre(), avant);
    await capture(page, 'attente');
    await page.reload(); // la vente survit à la fermeture de l'application
    await page.getByRole('heading', { name: DE_CET_APPAREIL }).waitFor();

    await retablir(o);
    await page.locator('section.carte').filter({ hasText: DE_CET_APPAREIL }).getByText('Enregistrée').waitFor({ timeout: 20000 });
    assert.match(await carte(page, DE_CET_APPAREIL), /V-\d{4}-000001/);
    assert.deepEqual([await nombre(), await base.stock()], [avant + 1, 93]);
    await bandeau(page, 'Connexion rétablie');
    await cliquer(page, 'Actualiser la page');
    await page.locator('.synchro').waitFor({ state: 'hidden' });
    assert.match(await carte(page, 'Mes ventes'), /hors connexion[^]*2 paquets, 3 bouteilles/);
    assert.deepEqual(erreurs, []);
    await o.fermer();
  });

  test('limites hors connexion : crédit, stock, comptage et autres opérations refusés', async () => {
    const o = await entrer(vendeur);
    const { page } = o;
    await aller(page, 'Caisse');
    await aller(page, 'Ventes');
    await couper(o);
    await page.getByLabel('Paquets', { exact: true }).fill('50');
    await cliquer(page, 'Vérifier la vente');
    await page.getByText('impossible de vendre plus que le dernier stock connu').waitFor();
    await page.getByLabel('Paquets', { exact: true }).fill('1');
    await page.getByLabel('Type de vente').selectOption('credit');
    await cliquer(page, 'Vérifier la vente');
    await page.getByText('Une vente à crédit exige une connexion').waitFor();
    await page.getByLabel('Type de vente').selectOption('cash');
    await vendre(page, 1);
    await aller(page, 'Caisse');
    await page.getByRole('button', { name: 'Compter' }).first().click();
    const d = await dialogue(page, 'Comptage impossible pour le moment');
    await cliquer(d, 'Fermer');
    await retablir(o);
    await page.locator('.synchro').filter({ hasText: /attente|Envoi/ }).waitFor({ state: 'hidden', timeout: 20000 });
    assert.equal(await base.stock(), 81);
    await o.fermer();
  });

  test('jeton expiré pendant la coupure : consultation, puis envoi avec une session renouvelée', async () => {
    essai.supabase.etat.dureeJeton = 60; // la bibliothèque le considère déjà comme expiré
    const o = await entrer(vendeur);
    essai.supabase.etat.dureeJeton = 3600;
    await couper(o);
    await o.page.reload();
    await titre(o.page, 'Tableau de bord');
    await aller(o.page, 'Ventes');
    await vendre(o.page, 1);
    await retablir(o);
    await o.page.locator('section.carte').filter({ hasText: DE_CET_APPAREIL }).getByText('Enregistrée').first().waitFor({ timeout: 30000 });
    assert.equal(await base.stock(), 69);
    await o.fermer();
  });

  test('deux appareils vendent les mêmes bouteilles : un refus, résolu par un responsable', async () => {
    const [un, deux] = [await entrer(vendeur), await entrer(vendeur2)];
    for (const o of [un, deux]) { await aller(o.page, 'Ventes'); await couper(o); }
    for (const o of [un, deux]) await vendre(o.page, 4);
    await retablir(un);
    await un.page.getByText('Enregistrée').first().waitFor({ timeout: 20000 });
    await retablir(deux);
    await deux.page.getByText('Refusée, à résoudre').waitFor({ timeout: 20000 });
    await bandeau(deux.page, '1 vente refusée à résoudre');
    assert.match(await carte(deux.page, DE_CET_APPAREIL), /Stock insuffisant/);
    assert.equal(await base.stock(), 21); // jamais négatif

    const r = await essai.ouvrir({ chemin: '#/tableau-de-bord' });
    await essai.connecter(r.page, admin);
    await r.page.getByText('1 vente hors connexion refusée attend votre décision').waitFor();
    await r.page.getByRole('link', { name: 'Voir les ventes' }).click();
    await titre(r.page, 'Ventes');
    assert.match(await carte(r.page, 'Ventes hors connexion refusées'), /4 paquets\s+18 000 FC\s+Stock insuffisant/);
    await capture(r.page, 'refus');
    await cliquer(r.page, 'Enregistrer');
    const d = await dialogue(r.page, 'Enregistrer cette vente ?');
    await cliquer(d, 'Enregistrer la vente');
    await d.locator('.message.erreur').filter({ hasText: 'Stock insuffisant' }).waitFor();
    await admin.rpc('enregistrer_approvisionnement', { p_cle: uuid(), p_items: [{ product_id: base.produit, packs: 20 }] });
    await cliquer(d, 'Enregistrer la vente');
    await succes(r.page, /V-\d{4}-\d{6} enregistrée/);
    await r.fermer();
    await cliquer(deux.page, 'Envoyer maintenant');
    await deux.page.locator('section.carte').filter({ hasText: DE_CET_APPAREIL }).getByText('Enregistrée').waitFor();
    assert.equal(await base.stock(), 213);
    for (const o of [un, deux]) { assert.deepEqual(o.erreurs, []); await o.fermer(); }
  });

  test('prix changé avant la vente : refus, puis vente écartée avec un motif', async () => {
    const o = await entrer(vendeur);
    await aller(o.page, 'Ventes');
    await couper(o);
    await admin.rpc('definir_prix', { p_product_id: base.produit, p_unit: 'pack', p_currency: 'CDF', p_amount: 5000 });
    await vendre(o.page, 1);
    await retablir(o);
    await o.page.getByText('Refusée, à résoudre').waitFor({ timeout: 20000 });
    await admin.rpc('definir_prix', { p_product_id: base.produit, p_unit: 'pack', p_currency: 'CDF', p_amount: 4500 });
    const r = await essai.ouvrir({ chemin: '#/ventes' });
    await essai.connecter(r.page, admin);
    await titre(r.page, 'Ventes');
    await cliquer(r.page, 'Écarter');
    const d = await dialogue(r.page, 'Écarter cette vente ?');
    await d.getByLabel('Motif').fill('Ressaisie au nouveau prix');
    await cliquer(d, 'Écarter la vente');
    await succes(r.page, 'Vente écartée');
    assert.equal(await r.page.getByRole('heading', { name: 'Ventes hors connexion refusées' }).count(), 0);
    await r.fermer();
    await cliquer(o.page, 'Envoyer maintenant');
    await o.page.getByText('Ressaisie au nouveau prix').waitFor();
    assert.equal(await base.stock(), 213);
    await o.fermer();
  });

  test('appareil partagé : une autre personne n’envoie rien et ne voit pas les données', async () => {
    const o = await entrer(vendeur);
    const { page } = o;
    await aller(page, 'Ventes');
    await couper(o);
    await vendre(page, 1);
    await cliquer(page, 'Déconnexion');
    await cliquer(await dialogue(page, 'Se déconnecter ?'), 'Me déconnecter');
    await page.getByText(/Ventes en attente sur cet appareil : Compte seller \(1\)/).waitFor();
    await page.reload();
    await page.getByRole('button', { name: 'Se connecter' }).waitFor(); // vraiment déconnecté, même sans réseau
    await retablir(o);
    const avant = await nombre();
    await essai.connecter(page, vendeur2);
    await titre(page, 'Ventes');
    assert.equal(await page.getByRole('heading', { name: DE_CET_APPAREIL }).count(), 0);
    assert.equal(await nombre(), avant);
    await cliquer(page, 'Déconnexion');
    await page.getByText(/Compte seller \(1\)/).waitFor();
    await essai.connecter(page, vendeur);
    await page.locator('section.carte').filter({ hasText: DE_CET_APPAREIL }).getByText('Enregistrée').waitFor({ timeout: 20000 });
    assert.equal(await nombre(), avant + 1);
    await o.fermer();
  });

  test('nouvelle version : proposée, appliquée seulement à la demande', async () => {
    const o = await entrer(vendeur);
    const { page } = o;
    const sw = await readFile(new URL('../../app/sw.js', import.meta.url), 'utf8');
    essai.site.fichiers['sw.js'] = sw.replace(/VERSION = '\w+'/, "VERSION = 'suivante'");
    essai.site.fichiers['css/base.css'] = `${await readFile(new URL('../../app/css/base.css', import.meta.url), 'utf8')}\n:root { --essai: oui; }`;
    const version = () => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--essai'));
    try {
      await page.evaluate(() => navigator.serviceWorker.getRegistration().then((r) => r.update()).then(() => {}));
      await page.getByText('Une nouvelle version').waitFor();
      assert.equal(await version(), '');
      await cliquer(page, 'Mettre à jour');
      await page.waitForFunction(() => getComputedStyle(document.documentElement).getPropertyValue('--essai') !== '');
      assert.equal((await page.evaluate(() => caches.keys())).length, 1);
    } finally {
      delete essai.site.fichiers['sw.js'];
      delete essai.site.fichiers['css/base.css'];
    }
    await o.fermer();
  });

  test('téléphone de 320 px : rien ne déborde hors connexion ; aucune anomalie', async () => {
    const o = await entrer(vendeur, { taille: { width: 320, height: 640 } });
    const { page } = o;
    await aller(page, 'Ventes');
    await couper(o);
    await vendre(page, 1);
    await bandeau(page, 'en attente');
    const deborde = () => page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
    assert.equal(await deborde(), false);
    await capture(page, 'telephone');
    await cliquer(page, 'Reçu provisoire');
    await page.getByRole('dialog', { name: 'Reçu' }).locator('.recu').waitFor();
    assert.equal(await deborde(), false);
    if (process.env.AWM_CAPTURES) await page.screenshot({ path: `${process.env.AWM_CAPTURES}/h-recu.png` });
    await cliquer(await dialogue(page, 'Reçu'), 'Fermer');
    await retablir(o);
    await page.locator('section.carte').filter({ hasText: DE_CET_APPAREIL }).getByText('Enregistrée').waitFor({ timeout: 20000 });
    await aller(page, 'Mon compte');
    await page.getByText('Tout est synchronisé').waitFor();
    await o.fermer();
    assert.deepEqual(await base.anomalies(), []);
  });
});
