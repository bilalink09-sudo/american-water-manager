import test, { after, before, describe } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID as uuid } from 'node:crypto';
import { creerBase } from '../outils/base.mjs';

let b, admin, vendeur, mado, jean;
const lister = (u, args = {}) => u.rpc('lister_clients', args);
const credit = async (u, client, devise, total, echeance = null) => u.rpc('enregistrer_vente', { p_cle: uuid(), p_kind: 'credit', p_currency: devise,
  p_items: [{ product_id: b.produit, packs: 1 }], p_expected_total: total, p_customer_id: client, p_due_date: echeance });

before(async () => {
  b = await creerBase();
  ({ admin, vendeur } = b);
  await admin.rpc('definir_prix', { p_product_id: b.produit, p_unit: 'pack', p_currency: 'USD', p_amount: 2.5 });
  await admin.rpc('enregistrer_approvisionnement', { p_cle: uuid(), p_items: [{ product_id: b.produit, packs: 20 }] });
  [mado, jean] = [uuid(), uuid()];
  await vendeur.rpc('enregistrer_client', { p_id: mado, p_name: 'Mado', p_phone: '+243 810 000 001' });
  await vendeur.rpc('enregistrer_client', { p_id: jean, p_name: 'jean 100%' });
});
after(() => b?.fermer());

describe('clients et coordonnées', { concurrency: false }, () => {
  test('dettes par devise, jamais additionnées, visibles de tous les vendeurs', async () => {
    await credit(vendeur, mado, 'CDF', 4500);
    await credit(b.vendeur2, mado, 'CDF', 4500, '2020-01-01');
    await credit(vendeur, mado, 'USD', 2.5);
    for (const u of [admin, vendeur, b.vendeur2]) {
      const [c] = await lister(u, { p_client_id: mado });
      assert.deepEqual([c.dettes, c.en_retard], [{ CDF: '9000.00', USD: '2.50' }, true]);
    }
    assert.deepEqual((await lister(vendeur, { p_debiteurs: true })).map((c) => c.nom), ['Mado']);
  });

  test('une vente annulée ou remboursée sort des dettes', async () => {
    const v = await credit(vendeur, jean, 'CDF', 4500);
    const w = await credit(vendeur, jean, 'CDF', 4500);
    assert.deepEqual((await lister(admin, { p_client_id: jean }))[0].dettes, { CDF: '9000.00' });
    await admin.rpc('annuler_vente', { p_cle: uuid(), p_sale_id: v.id, p_reason: 'Erreur de saisie', p_account_id: null });
    const [{ id }] = await b.sql('select id from public.credits where sale_id = $1', [w.id]);
    await admin.rpc('ouvrir_caisse', { p_currency: 'CDF' });
    await admin.rpc('enregistrer_remboursement', { p_cle: uuid(), p_credit_id: id, p_currency: 'CDF', p_amount: 4500 });
    const [c] = await lister(admin, { p_client_id: jean });
    assert.deepEqual([c.dettes, c.en_retard], [{}, false]);
  });

  test('recherche par nom ou téléphone, caractères spéciaux pris à la lettre, pages', async () => {
    const noms = async (args) => (await lister(vendeur, args)).map((c) => c.nom);
    assert.deepEqual(await noms({ p_recherche: ' MAD' }), ['Mado']);
    assert.deepEqual(await noms({ p_recherche: '0810000' }), []);
    assert.deepEqual(await noms({ p_recherche: '8100 00' }), ['Mado']);
    assert.deepEqual(await noms({ p_recherche: '%' }), ['jean 100%']);
    assert.deepEqual(await noms({ p_recherche: "' or 1=1 --" }), []);
    assert.deepEqual(await noms({ p_nombre: 1 }), ['jean 100%']);
    assert.deepEqual(await noms({ p_debut: 1, p_nombre: 1 }), ['Mado']);
  });

  test('coordonnées du reçu : vides au départ, super admin seulement, auditées', async () => {
    assert.deepEqual(await vendeur.lire('select * from public.depot'), [{ id: true, name: 'American Water', address: null, phone: null, legal: null, footer: null }]);
    const saisie = { p_name: ' Dépôt essai ', p_address: 'Avenue 1', p_phone: '', p_legal: null, p_footer: 'Merci' };
    for (const u of [vendeur, admin]) await assert.rejects(u.rpc('enregistrer_depot', saisie), (e) => e.detail === 'acces_refuse');
    await b.superAdmin.rpc('enregistrer_depot', saisie);
    assert.deepEqual(await vendeur.lire('select name, address, phone, legal, footer from public.depot'),
      [{ name: 'Dépôt essai', address: 'Avenue 1', phone: null, legal: null, footer: 'Merci' }]);
    const [{ details }] = await b.sql("select details from public.audit_logs where action = 'depot.modification'");
    assert.equal(details.avant.name, 'American Water');
    assert.equal(details.apres.name, 'Dépôt essai');
    await assert.rejects(b.superAdmin.rpc('enregistrer_depot', { ...saisie, p_name: ' ' }), (e) => e.detail === 'nom_invalide');
    await assert.rejects(b.superAdmin.rpc('enregistrer_depot', { ...saisie, p_phone: '1'.repeat(61) }), (e) => e.detail === 'texte_trop_long');
  });

  test('aucune incohérence', async () => assert.deepEqual(await b.anomalies(), []));
});
