// Rapports, journal d'audit, rôles, permissions et correction de caisse, depuis l'écran.
import test, { after, before, describe } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID as uuid } from 'node:crypto';
import { normaliser, preparer } from '../outils/navigateur.mjs';

let essai, base, admin, vendeur, superAdmin, titre, carte;
const cliquer = (zone, nom) => zone.getByRole('button', { name: nom, exact: true }).click();
const succes = (page, texte) => page.locator('main .message.succes').filter({ hasText: texte }).waitFor();
const dialogue = async (page, nom) => { const d = page.getByRole('dialog', { name: nom }); await d.waitFor(); return d; };

before(async () => {
  essai = await preparer();
  ({ base, titre, carte } = essai);
  ({ admin, vendeur, superAdmin } = base);
  await base.sql("update public.profiles set full_name = 'Vendeur Un' where id = $1", [vendeur.id]);
  await admin.rpc('enregistrer_approvisionnement', { p_cle: uuid(), p_items: [{ product_id: base.produit, packs: 50 }] });
  const client = uuid();
  await admin.rpc('enregistrer_client', { p_id: client, p_name: 'Client Un' });
  for (const u of [vendeur, base.vendeur2]) await u.rpc('ouvrir_caisse', { p_currency: 'CDF' });
  const vendre = (qui, plus) => qui.rpc('enregistrer_vente', { p_cle: uuid(), p_kind: 'cash', p_currency: 'CDF', p_items: [{ product_id: base.produit, packs: 2, bottles: 3 }], p_expected_total: 10500, ...plus });
  await vendre(vendeur);
  await vendre(base.vendeur2, { p_kind: 'credit', p_customer_id: client, p_items: [{ product_id: base.produit, packs: 4, bottles: 4 }], p_expected_total: 20000, p_paid: 5000 });
  await admin.rpc('mouvement_externe', { p_cle: uuid(), p_currency: 'CDF', p_amount: 10000, p_reason: 'Départ' });
  await admin.rpc('controler_caisse_principale', { p_cle: uuid(), p_currency: 'CDF', p_expected_theoretical: 10000, p_counted: 9000, p_notes: 'Billet manquant' });
});
after(() => essai?.fermer());

async function entrer(utilisateur, chemin, nomPage, options = {}) {
  const o = await essai.ouvrir({ chemin: `#/${chemin}`, ...options });
  await essai.connecter(o.page, utilisateur);
  await titre(o.page, nomPage);
  return o;
}

describe('administration', { concurrency: false }, () => {
  test('rapport : indicateurs distincts, périodes prêtes et dates au choix', async () => {
    const { page, erreurs, fermer } = await entrer(admin, 'rapports', 'Rapports');
    assert.match(await carte(page, 'Chiffre d’affaires'), /30 500 FC/);
    assert.match(await carte(page, 'Créances à ce jour'), /15 000 FC/);
    assert.match(await carte(page, 'Ventes'), /30 500 FC\s+15 500 FC\s+15 000 FC\s+15 250 FC/);
    assert.match(await carte(page, 'Stock'), /50 paquets\s+/);
    await page.getByText('Aucun bénéfice n’est calculé').waitFor();
    await page.getByLabel('Période').selectOption('hier');
    await page.locator('section.carte').filter({ has: page.getByRole('heading', { name: 'Ventes', exact: true }) }).getByText('Aucune opération').waitFor();
    await page.getByLabel('Période').selectOption('annee');
    assert.match(await page.getByLabel('Du', { exact: true }).inputValue(), /^20\d\d-01-01$/);
    // Plus de deux mois, quel que soit le jour du test : en janvier, « Cette année » s'affiche par jour.
    await page.getByLabel('Du', { exact: true }).fill('2020-01-01');
    await page.getByLabel('Du', { exact: true }).dispatchEvent('change');
    await page.getByRole('heading', { name: 'Évolution par mois' }).waitFor();
    assert.match(await carte(page, 'Évolution par mois'), /(janvier|février|mars|avril|mai|juin|juillet|août|septembre|octobre|novembre|décembre) 20\d\d[^]*30 500 FC/);
    await page.getByLabel('Au', { exact: true }).fill('2019-01-01');
    await page.getByLabel('Au', { exact: true }).dispatchEvent('change');
    await page.getByText('La date de début est après').waitFor();
    assert.equal(await page.getByLabel('Période').inputValue(), 'libre');
    assert.deepEqual(erreurs, []);
    await fermer();
  });

  test('rapports et audit fermés à ceux qui n’y ont pas droit', async () => {
    const v = await entrer(vendeur, 'mon-compte', 'Mon compte');
    for (const chemin of ['rapports', 'audit', 'parametres']) {
      await v.page.goto(`${essai.adresse}#/${chemin}`);
      await v.page.getByText('ne vous est pas accessible').waitFor();
      await v.page.goto(`${essai.adresse}#/mon-compte`);
      await titre(v.page, 'Mon compte');
    }
    await v.fermer();
    const a = await essai.ouvrir({ chemin: '#/audit' });
    await essai.connecter(a.page, admin);
    await a.page.getByText('ne vous est pas accessible').waitFor();
    await a.fermer();
  });

  test('remboursements par les vendeurs : autorisés, utilisés, puis retirés', async () => {
    const v = await entrer(vendeur, 'clients', 'Clients et crédits');
    await v.page.getByRole('link', { name: 'Client Un' }).click();
    await titre(v.page, 'Client Un');
    assert.equal(await v.page.getByRole('button', { name: 'Encaisser' }).count(), 0);
    const { page, erreurs, fermer } = await entrer(superAdmin, 'parametres', 'Paramètres');
    await cliquer(page, 'Autoriser les vendeurs');
    await cliquer(await dialogue(page, /Autoriser les vendeurs/), 'Autoriser');
    await succes(page, 'Autorisation accordée');
    await v.page.reload();
    await cliquer(v.page, 'Encaisser');
    const d = await dialogue(v.page, 'Encaisser un remboursement');
    await d.getByLabel('Montant reçu').fill('5000');
    await cliquer(d, 'Enregistrer le remboursement');
    const recu = await dialogue(v.page, 'Reçu');
    await recu.locator('.recu').waitFor();
    assert.match(normaliser(await recu.innerText()), /Encaissé par\s+Vendeur Un\s+Client\s+Client Un[^]*Reste à payer\s+10 000 FC/);
    await cliquer(page, 'Retirer l’autorisation');
    await cliquer(await dialogue(page, /Retirer/), 'Retirer l’autorisation');
    await succes(page, 'Autorisation retirée');
    await v.page.reload();
    await titre(v.page, 'Client Un');
    assert.equal(await v.page.getByRole('button', { name: 'Encaisser' }).count(), 0);
    assert.deepEqual([...erreurs, ...v.erreurs], []);
    await v.fermer();
    await fermer();
  });

  test('rôle modifié par le super administrateur, effectif aussitôt ; un administrateur ne le peut pas', async () => {
    const cible = await base.creer('seller');
    await base.sql("update public.profiles set full_name = 'Personne Promue' where id = $1", [cible.id]);
    const p = await entrer(cible, 'stock', 'Stock');
    const { page, fermer } = await entrer(superAdmin, 'utilisateurs', 'Utilisateurs');
    const ligne = page.locator('tr').filter({ hasText: 'Personne Promue' });
    await cliquer(ligne, 'Modifier');
    const d = await dialogue(page, /Modifier Personne/);
    await d.getByLabel('Rôle').selectOption('admin');
    await cliquer(d, 'Enregistrer');
    await succes(page, 'Compte modifié');
    await p.page.getByRole('link', { name: 'Tableau de bord' }).click();
    await p.page.getByRole('link', { name: 'Rapports' }).waitFor();
    await p.fermer();
    await cliquer(page.locator('tr').filter({ hasText: 'Super administrateur' }), 'Modifier');
    assert.equal(await (await dialogue(page, /Modifier Super/)).getByLabel('Rôle').count(), 0); // jamais son propre rôle
    await fermer();

    const a = await entrer(admin, 'utilisateurs', 'Utilisateurs');
    assert.equal(await a.page.locator('tr').filter({ hasText: 'Super' }).getByRole('button').count(), 0);
    await cliquer(a.page.locator('tr').filter({ hasText: 'Vendeur Un' }), 'Modifier');
    const m = await dialogue(a.page, /Modifier Vendeur Un/);
    assert.equal(await m.getByLabel('Rôle').count(), 0);
    await m.getByLabel('Nom complet').fill('Vendeur Premier');
    await cliquer(m, 'Enregistrer');
    await succes(a.page, 'Compte modifié');
    await a.fermer();
  });

  test('correction de caisse : absente pour un administrateur, tracée pour le super administrateur', async () => {
    const a = await entrer(admin, 'caisse/controles', 'Contrôles');
    assert.match(await carte(a.page, 'Contrôles de la caisse principale'), /-1 000 FC/);
    assert.equal(await a.page.getByRole('button', { name: 'Corriger le solde' }).count(), 0);
    await a.fermer();
    const { page, erreurs, fermer } = await entrer(superAdmin, 'caisse/controles', 'Contrôles');
    await cliquer(page, 'Corriger le solde');
    const d = await dialogue(page, /Corriger le solde/);
    await d.getByLabel('Motif').fill('Billet perdu');
    await cliquer(d, 'Corriger le solde');
    await succes(page, 'Solde corrigé : 9 000 FC');
    assert.match(await carte(page, 'Contrôles de la caisse principale'), /Corrigé Billet perdu \(Super\)/);
    await page.goto(`${essai.adresse}#/caisse/mouvements`);
    await titre(page, 'Mouvements de caisse');
    assert.match(await carte(page, 'Mouvements'), /Correction après contrôle[^]*Billet perdu/);
    assert.deepEqual(erreurs, []);
    await fermer();
  });

  test('journal d’audit : filtres, détail lisible, historique d’une personne', async () => {
    const { page, erreurs, fermer } = await entrer(superAdmin, 'audit', 'Journal d’audit');
    const tout = await carte(page, 'Opérations');
    for (const t of ['Correction de caisse', 'Permission modifiée', 'Compte modifié', 'Connexion', 'Vente']) assert.ok(tout.includes(t), t);
    await page.getByLabel('Type d’opération').selectOption('caisse');
    await page.locator('section.carte').filter({ hasNotText: 'Connexion' }).waitFor();
    await page.locator('tr').filter({ hasText: 'Correction de caisse' }).getByRole('button', { name: 'Voir' }).click();
    assert.match(normaliser(await (await dialogue(page, 'Correction de caisse')).innerText()), /montant\s+-1 000 FC\s+solde\s+9 000 FC|solde\s+9 000 FC[^]*montant\s+-1 000 FC/);
    await cliquer(await dialogue(page, 'Correction de caisse'), 'Fermer');
    await page.goto(`${essai.adresse}#/utilisateurs`);
    await titre(page, 'Utilisateurs');
    await page.locator('tr').filter({ hasText: 'Vendeur Premier' }).getByRole('link', { name: 'Historique' }).click();
    await titre(page, 'Journal d’audit');
    assert.equal(await page.getByLabel('Utilisateur').inputValue(), vendeur.id);
    const sien = await carte(page, 'Opérations');
    assert.ok(sien.includes('Remboursement') && !sien.includes('Correction de caisse'));
    assert.deepEqual(erreurs, []);
    await fermer();
  });

  test('téléphone de 320 et 390 px : aucune page ne déborde', async () => {
    for (const width of [320, 390]) {
      const { page, fermer } = await entrer(superAdmin, 'rapports', 'Rapports', { taille: { width, height: 740 } });
      for (const [chemin, nom] of [['rapports', 'Rapports'], ['audit', 'Journal d’audit'], ['utilisateurs', 'Utilisateurs'], ['parametres', 'Paramètres'], ['caisse/controles', 'Contrôles']]) {
        await page.goto(`${essai.adresse}#/${chemin}`);
        await titre(page, nom);
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, `${chemin} ${width}`);
        if (process.env.AWM_CAPTURES) await page.screenshot({ path: `${process.env.AWM_CAPTURES}/a-${chemin.replace('/', '-')}-${width}.png`, fullPage: true });
      }
      await fermer();
    }
    const { page, fermer } = await entrer(admin, 'rapports', 'Rapports');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    if (process.env.AWM_CAPTURES) await page.screenshot({ path: `${process.env.AWM_CAPTURES}/a-rapports-1366.png`, fullPage: true });
    await fermer();
    assert.deepEqual(await base.anomalies(), []);
  });
});
