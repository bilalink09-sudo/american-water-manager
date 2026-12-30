// Commerciaux de terrain : une bouteille gagnée par paquet payé (décision Q14).
import test, { after, before, describe } from 'node:test';
import assert from 'node:assert/strict';
import { creerBase, refus, uuid } from '../outils/base.mjs';

let b, admin, vendeur, jean, autre, jour;
const vendre = (packs, plus = {}) => vendeur.rpc('enregistrer_vente', { p_cle: uuid(), p_kind: 'cash', p_currency: 'CDF', p_customer_id: jean,
  p_items: [{ product_id: b.produit, packs }], p_expected_total: packs * 4500, ...plus });
const remettre = (bouteilles, qui = vendeur, cle = uuid(), client = jean) => qui.rpc('remettre_bonus', { p_cle: cle, p_customer_id: client, p_product_id: b.produit, p_bottles: bouteilles });
const bilan = async (client = jean, qui = vendeur, du = jour) => {
  const l = (await qui.rpc('lister_commerciaux', { p_du: du, p_au: jour })).find((x) => x.id === client);
  return l && [l.paquets, l.remises, l.disponible, l.en_attente];
};
const rembourser = async (vente, montant) => {
  const [{ id }] = await b.sql('select id from public.credits where sale_id = $1', [vente.id]);
  return admin.rpc('enregistrer_remboursement', { p_cle: uuid(), p_credit_id: id, p_currency: 'CDF', p_amount: montant });
};

before(async () => {
  b = await creerBase();
  ({ admin, vendeur } = b);
  jour = (await b.sql("select ((now() at time zone 'Africa/Kinshasa')::date)::text j"))[0].j;
  await admin.rpc('enregistrer_approvisionnement', { p_cle: uuid(), p_items: [{ product_id: b.produit, packs: 200 }] });
  [jean, autre] = [uuid(), uuid()];
  await vendeur.rpc('enregistrer_client', { p_id: jean, p_name: 'Commercial essai' });
  await vendeur.rpc('enregistrer_client', { p_id: autre, p_name: 'Client ordinaire' });
  for (const u of [vendeur, admin]) await u.rpc('ouvrir_caisse', { p_currency: 'CDF' });
});
after(() => b?.fermer());

describe('commerciaux et bonus', { concurrency: false }, () => {
  test('seul un responsable désigne un commercial ; les ventes d’avant ne comptent pas', async () => {
    await vendre(5);
    await assert.rejects(vendeur.rpc('definir_commercial', { p_customer_id: jean, p_commercial: true }), refus('acces_refuse'));
    await assert.rejects(admin.rpc('definir_commercial', { p_customer_id: uuid(), p_commercial: true }), refus('client_introuvable'));
    assert.equal(await bilan(), undefined);
    for (let i = 0; i < 2; i += 1) await admin.rpc('definir_commercial', { p_customer_id: jean, p_commercial: true });
    assert.equal((await b.sql("select from public.audit_logs where action = 'client.commercial'")).length, 1);
    assert.deepEqual(await bilan(), [0, 0, 0, 0]);
  });

  test('15 paquets payés donnent 15 bouteilles ; la remise sort du stock sans toucher à la caisse', async () => {
    await vendre(15);
    await vendeur.rpc('enregistrer_vente', { p_cle: uuid(), p_kind: 'cash', p_currency: 'CDF', p_customer_id: jean, p_items: [{ product_id: b.produit, bottles: 4 }], p_expected_total: 2000 });
    assert.deepEqual(await bilan(), [15, 0, 15, 0]);
    const [stock, caisses] = [await b.stock(), await b.sql('select id, balance from public.cash_accounts order by id')];
    const cle = uuid();
    const r = await remettre(10, vendeur, cle);
    assert.match(r.reference, /^B-\d{4}-000001$/);
    assert.equal(r.reste, 5);
    assert.deepEqual(await remettre(10, vendeur, cle), r); // renvoi : rien de plus
    assert.equal(await b.stock(), stock - 10);
    assert.deepEqual(await b.sql('select id, balance from public.cash_accounts order by id'), caisses);
    assert.deepEqual(await bilan(), [15, 10, 5, 0]);
  });

  test('jamais plus que le bonus gagné, ni pour un client ordinaire', async () => {
    await vendre(3, { p_customer_id: autre });
    const stock = await b.stock();
    for (const n of [6, 1000000]) await assert.rejects(remettre(n), refus('bonus_insuffisant'));
    for (const n of [0, -5, null]) await assert.rejects(remettre(n), refus('quantite_invalide'));
    await assert.rejects(remettre(1, admin, uuid(), autre), refus('bonus_insuffisant'));
    await assert.rejects(remettre(1, admin, uuid(), uuid()), refus('bonus_insuffisant'));
    assert.equal(await b.stock(), stock);
  });

  test('deux remises simultanées ne dépassent pas le bonus', async () => {
    const r = await Promise.allSettled([remettre(4), remettre(4, admin), remettre(4)]);
    assert.equal(r.filter((x) => x.status === 'fulfilled').length, 1);
    assert.deepEqual(await bilan(), [15, 14, 1, 0]);
  });

  test('à crédit : seuls les paquets entiers déjà payés comptent', async () => {
    const v = await vendre(10, { p_kind: 'credit', p_paid: 10000 }); // 2,2 paquets
    assert.deepEqual(await bilan(), [25, 14, 3, 8]);
    await rembourser(v, 3500); // 13 500 FC : exactement 3 paquets
    assert.deepEqual(await bilan(), [25, 14, 4, 7]);
    await rembourser(v, 31500);
    assert.deepEqual(await bilan(), [25, 14, 11, 0]);
  });

  test('vente annulée après la remise : le bonus en trop se déduit des suivants', async () => {
    await remettre(11);
    const v = await vendre(6);
    await remettre(6);
    await admin.rpc('annuler_vente', { p_cle: uuid(), p_sale_id: v.id, p_reason: 'Retour', p_account_id: (await b.sql("select account_id a from public.cash_sessions where user_id = $1", [vendeur.id]))[0].a });
    assert.deepEqual(await bilan(), [25, 31, -6, 0]);
    await vendre(5);
    await assert.rejects(remettre(1), refus('bonus_insuffisant'));
    await vendre(2);
    assert.equal((await bilan())[2], 1);
  });

  test('annulation par un responsable avec motif ; historique protégé', async () => {
    const { id } = await remettre(1);
    const stock = await b.stock();
    const annuler = (qui, motif) => qui.rpc('annuler_bonus', { p_cle: uuid(), p_bonus_id: id, p_reason: motif });
    await assert.rejects(annuler(vendeur, 'Erreur'), refus('acces_refuse'));
    await assert.rejects(annuler(admin, ' '), refus('motif_requis'));
    await annuler(admin, 'Erreur de saisie');
    await assert.rejects(annuler(admin, 'Encore'), refus('deja_annule'));
    assert.equal(await b.stock(), stock + 1);
    assert.equal((await bilan())[2], 1);
    await assert.rejects(b.sql('delete from public.bonus_deliveries'), refus('historique_protege'));
    await assert.rejects(b.sql('update public.bonus_deliveries set bottles = 1'), refus('historique_protege'));
  });

  test('un vendeur ne lit que ses remises ; le rapport compte les bonus à part', async () => {
    const lignes = await vendeur.lire('select delivered_by from public.bonus_deliveries');
    assert.ok(lignes.length > 0 && lignes.every((l) => l.delivered_by === vendeur.id));
    assert.deepEqual(await b.vendeur2.lire('select * from public.bonus_deliveries'), []);
    const [s] = (await admin.rpc('rapport_activite', { p_du: jour, p_au: jour })).stock;
    assert.equal(s.bonus, -31);
    assert.equal(s.debut + s.recu + s.vendu + s.bonus + s.perdu + s.inventaire, s.fin);
    await assert.rejects(vendeur.rpc('lister_commerciaux', { p_du: jour, p_au: '2020-01-01' }), refus('periode_invalide'));
  });

  test('statut retiré : le bonus gagné reste dû, les nouvelles ventes n’en donnent plus', async () => {
    await admin.rpc('definir_commercial', { p_customer_id: jean, p_commercial: false });
    await vendre(4);
    assert.equal((await bilan())[2], 1);
    await remettre(1);
    assert.equal((await bilan())[2], 0);
  });

  test('aucune incohérence', async () => assert.deepEqual(await b.anomalies(), []));
});
