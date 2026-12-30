// Commerciaux de terrain et bonus, depuis l'écran.
import test, { after, before, describe } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID as uuid } from 'node:crypto';
import { normaliser, preparer } from '../outils/navigateur.mjs';

let essai, base, ouvrir, connecter, titre, carte, admin, vendeur;
const fenetre = (page) => page.locator('dialog[open]');
const cliquer = (zone, nom) => zone.getByRole('button', { name: nom, exact: true }).click();
const succes = (page, texte) => page.locator('main .message.succes').filter({ hasText: texte }).waitFor();

before(async () => {
  essai = await preparer();
  ({ base, ouvrir, connecter, titre, carte } = essai);
  ({ admin, vendeur } = base);
  await admin.rpc('enregistrer_approvisionnement', { p_cle: uuid(), p_items: [{ product_id: base.produit, packs: 100 }] });
  await vendeur.rpc('ouvrir_caisse', { p_currency: 'CDF' });
});
after(() => essai?.fermer());

async function entrer(utilisateur, options = {}) {
  const o = await ouvrir({ chemin: '#/commerciaux', ...options });
  await connecter(o.page, utilisateur);
  await titre(o.page, 'Commerciaux et bonus');
  return o;
}

describe('commerciaux', { concurrency: false }, () => {
  test('un responsable déclare un commercial, puis retire et remet le statut depuis sa fiche', async () => {
    const { page, erreurs, fermer } = await entrer(admin);
    assert.match(await carte(page, 'Commerciaux'), /Aucun commercial déclaré/);
    await cliquer(page, 'Nouveau commercial');
    await fenetre(page).getByLabel('Nom du client').fill('Commercial essai');
    await cliquer(fenetre(page), 'Enregistrer');
    await succes(page, 'Commercial essai est enregistré comme commercial');
    await page.getByRole('link', { name: 'Commercial essai' }).click();
    await titre(page, 'Commercial essai');
    for (const [nom, message] of [['Retirer le statut de commercial', 'Statut de commercial retiré'], ['Déclarer commercial', 'Commercial enregistré']]) {
      await cliquer(page, nom);
      await cliquer(fenetre(page), 'Confirmer');
      await succes(page, message);
    }
    assert.deepEqual(await base.sql('select name, commercial from public.customers'), [{ name: 'Commercial essai', commercial: true }]);
    assert.deepEqual(erreurs, []);
    await fermer();
  });

  test('sur téléphone, un vendeur vend 15 paquets puis remet 15 bouteilles', async () => {
    const { page, erreurs, fermer } = await entrer(vendeur, { taille: { width: 360, height: 740 } });
    assert.equal(await page.getByRole('button', { name: 'Nouveau commercial' }).count(), 0);
    assert.equal(await page.getByRole('button', { name: 'Remettre', exact: true }).count(), 0);
    const [{ id }] = await base.sql('select id from public.customers');
    await vendeur.rpc('enregistrer_vente', { p_cle: uuid(), p_kind: 'cash', p_currency: 'CDF', p_customer_id: id, p_items: [{ product_id: base.produit, packs: 15 }], p_expected_total: 67500 });
    await page.reload();
    await titre(page, 'Commerciaux et bonus');
    assert.match(await carte(page, 'Commerciaux'), /Commercial essai[^]*15[^]*0 bouteille[^]*15 bouteilles/);
    await cliquer(page, 'Remettre');
    const saisie = fenetre(page).getByLabel('Bouteilles remises');
    assert.equal(await saisie.inputValue(), '15');
    await saisie.fill('16');
    await cliquer(fenetre(page), 'Enregistrer la remise');
    assert.match(await fenetre(page).locator('.message.erreur').innerText(), /15 bouteilles/);
    await saisie.fill('15');
    await cliquer(fenetre(page), 'Enregistrer la remise');
    await succes(page, /Bonus B-\d{4}-000001 remis à Commercial essai : 15 bouteilles/);
    assert.match(await carte(page, 'Bonus que j’ai remis'), /B-\d{4}-000001[^]*15 bouteilles[^]*Remis/);
    assert.equal(await base.stock(), 1200 - 180 - 15);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    assert.deepEqual(erreurs, []);
    await fermer();
  });

  test('connexion coupée après l’envoi : recommencer ne donne pas deux bonus', async () => {
    const [{ id }] = await base.sql('select id from public.customers');
    await vendeur.rpc('enregistrer_vente', { p_cle: uuid(), p_kind: 'cash', p_currency: 'CDF', p_customer_id: id, p_items: [{ product_id: base.produit, packs: 2 }], p_expected_total: 9000 });
    const { page, fermer } = await entrer(vendeur);
    let coupe = true;
    await page.route('**/rpc/remettre_bonus', async (r) => {
      if (!coupe) return r.fallback();
      coupe = false;
      const { p_cle, ...args } = r.request().postDataJSON();
      await vendeur.rpc('remettre_bonus', { p_cle, ...args });
      return r.abort();
    });
    await cliquer(page, 'Remettre');
    await fenetre(page).getByLabel('Bouteilles remises').fill('1');
    await cliquer(fenetre(page), 'Enregistrer la remise');
    await fenetre(page).locator('.message.erreur').waitFor();
    await cliquer(fenetre(page), 'Enregistrer la remise');
    await succes(page, '1 bouteille');
    assert.equal((await base.sql('select from public.bonus_deliveries')).length, 2);
    await fermer();
  });

  test('un responsable annule une remise ; stock et rapport le montrent', async () => {
    const { page, erreurs, fermer } = await entrer(admin);
    await page.locator('tr').filter({ hasText: '000001' }).getByRole('button', { name: 'Annuler', exact: true }).click();
    await fenetre(page).getByLabel('Motif').fill('Erreur de saisie');
    await cliquer(fenetre(page), 'Annuler la remise');
    await succes(page, 'annulé');
    assert.equal(await base.stock(), 1200 - 204 - 1);
    await page.getByRole('link', { name: 'Stock', exact: true }).click();
    await titre(page, 'Stock');
    assert.match(await carte(page, 'Mouvements de stock'), /Bonus annulé[^]*B-\d{4}-000001[^]*Bonus remis/);
    await page.getByRole('link', { name: 'Rapports' }).click();
    await titre(page, 'Rapports');
    assert.match(normaliser(await carte(page, 'Stock')), /Bonus[^]*−1 bouteille/i);
    assert.deepEqual(erreurs, []);
    await fermer();
  });
});
