// Plusieurs utilisateurs en même temps, sur de vraies connexions parallèles.
import test, { after, before, describe } from 'node:test';
import assert from 'node:assert/strict';
import { creerBase, uuid } from '../outils/base.mjs';

let b, vendeurs, produit;
const vendre = (v, cle = uuid(), packs = 1) => v.rpc('enregistrer_vente', { p_cle: cle, p_kind: 'cash', p_currency: 'CDF',
  p_items: [{ product_id: produit, packs }], p_expected_total: 4500 * packs });
const bilan = (r) => ({ ok: r.filter((x) => x.status === 'fulfilled').length, codes: r.filter((x) => x.status === 'rejected').map((x) => x.reason.detail ?? x.reason.code) });
const approvisionner = (packs) => b.admin.rpc('enregistrer_approvisionnement', { p_cle: uuid(), p_items: [{ product_id: produit, packs }] });

before(async () => {
  b = await creerBase();
  produit = b.produit;
  vendeurs = [b.vendeur, b.vendeur2, await b.creer('seller'), await b.creer('seller')];
  for (const v of [...vendeurs, b.admin]) await v.rpc('ouvrir_caisse', { p_currency: 'CDF' });
});
after(() => b?.fermer());

describe('concurrence', { concurrency: false }, () => {
  test('11. deux ventes simultanées du dernier paquet : une seule passe', async () => {
    for (let i = 0; i < 10; i += 1) {
      await approvisionner(1);
      const r = bilan(await Promise.allSettled([vendre(vendeurs[0]), vendre(vendeurs[1])]));
      assert.deepEqual(r, { ok: 1, codes: ['stock_insuffisant'] });
      assert.equal(await b.stock(), 0);
    }
  });

  test('40 ventes simultanées pour 25 paquets : exactement 25', async () => {
    await approvisionner(25);
    const r = bilan(await Promise.allSettled(Array.from({ length: 40 }, (_, i) => vendre(vendeurs[i % 4]))));
    assert.equal(r.ok, 25);
    assert.ok(r.codes.every((c) => c === 'stock_insuffisant'), r.codes.join());
    assert.equal(await b.stock(), 0);
  });

  test('12. la même clé envoyée 8 fois en parallèle : une seule vente', async () => {
    await approvisionner(10);
    const cle = uuid();
    const r = await Promise.all(Array.from({ length: 8 }, () => vendre(vendeurs[0], cle)));
    assert.equal(new Set(r.map((x) => x.id)).size, 1);
    assert.equal(await b.stock(), 108);
  });

  test('remboursements simultanés : la dette n’est jamais dépassée', async () => {
    const client = uuid();
    await b.admin.rpc('enregistrer_client', { p_id: client, p_name: 'Débiteur' });
    const v = await b.admin.rpc('enregistrer_vente', { p_cle: uuid(), p_kind: 'credit', p_currency: 'CDF', p_customer_id: client,
      p_items: [{ product_id: produit, packs: 1 }], p_expected_total: 4500 });
    const [c] = await b.sql('select id from public.credits where sale_id = $1', [v.id]);
    const r = bilan(await Promise.allSettled(Array.from({ length: 5 }, () => b.admin.rpc('enregistrer_remboursement',
      { p_cle: uuid(), p_credit_id: c.id, p_currency: 'CDF', p_amount: 2000 }))));
    assert.equal(r.ok, 2);
    assert.ok(r.codes.every((x) => x === 'remboursement_excessif'), r.codes.join());
  });

  test('annulations, ventes, transferts et comptage mêlés : ni interblocage ni incohérence', async () => {
    await approvisionner(200);
    const principale = await b.principale('CDF');
    await b.admin.rpc('mouvement_externe', { p_cle: uuid(), p_currency: 'CDF', p_amount: 1000000, p_reason: 'Fonds' });
    const comptes = await b.sql('select a.id, a.user_id from public.cash_accounts a where user_id = any($1)', [vendeurs.map((v) => v.id)]);
    const ventes = await Promise.all(vendeurs.flatMap((v) => [vendre(v), vendre(v), vendre(v)]));
    const transfert = (de, vers) => b.admin.rpc('transferer_fonds', { p_cle: uuid(), p_from_account: de, p_to_account: vers, p_currency: 'CDF', p_amount: 100, p_reason: 'Appoint' });
    const [s] = await b.sql('select id from public.cash_sessions where user_id = $1', [vendeurs[3].id]);
    const r = bilan(await Promise.allSettled([
      ...ventes.map((v) => b.admin.rpc('annuler_vente', { p_cle: uuid(), p_sale_id: v.id, p_reason: 'Essai', p_account_id: principale })),
      ...vendeurs.flatMap((v) => [vendre(v, uuid(), 2), vendre(v)]),
      ...comptes.flatMap((c) => [transfert(principale, c.id), transfert(c.id, principale)]),
      vendeurs[3].rpc('compter_caisse', { p_session_id: s.id, p_counted: 0 }),
    ]));
    // Seul refus possible : la caisse que l'on vient de compter.
    assert.ok(r.codes.every((c) => c === 'caisse_non_ouverte'), r.codes.join());
    assert.deepEqual(await b.anomalies(), []);
  });
});
