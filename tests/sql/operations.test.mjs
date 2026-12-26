// Scénarios commerciaux du cahier des charges (numéros du plan d'implémentation).
import test, { after, before, describe } from 'node:test';
import assert from 'node:assert/strict';
import { creerBase, refus, uuid } from '../outils/base.mjs';

let b, admin, vendeur, client, caisse, principale;
const articles = (packs, bottles) => [{ product_id: b.produit, packs, bottles }];
const vente = (packs, bottles, total, plus = {}) => vendeur.rpc('enregistrer_vente', {
  p_cle: uuid(), p_kind: 'cash', p_currency: 'CDF', p_items: articles(packs, bottles), p_expected_total: total, ...plus,
});
const credit = (packs, bottles, total, paye) => vente(packs, bottles, total, { p_kind: 'credit', p_customer_id: client, p_paid: paye });
const dette = async (venteId) => (await b.sql('select * from public.credits where sale_id = $1', [venteId]))[0];

/** Vérifie qu'un refus n'a laissé aucune trace. */
async function sansEffet(action, code) {
  const etat = () => b.sql(`select (select count(*) from public.sales) v, (select count(*) from public.payments) p,
    (select count(*) from public.stock_movements) s, (select count(*) from public.cash_movements) c,
    (select count(*) from public.audit_logs) a, (select count(*) from private.idempotency_keys) k,
    (select coalesce(sum(last), 0) from private.reference_counters) r`);
  const avant = await etat();
  await assert.rejects(action, refus(code));
  assert.deepEqual(await etat(), avant);
}

before(async () => {
  b = await creerBase();
  ({ admin, vendeur } = b);
  client = uuid();
  await vendeur.rpc('enregistrer_client', { p_id: client, p_name: 'Client test' });
  caisse = (await vendeur.rpc('ouvrir_caisse', { p_currency: 'CDF' })).account_id;
  principale = await b.principale('CDF');
});
after(() => b?.fermer());

describe('scénarios', { concurrency: false }, () => {
  test('1. réception de 50 paquets = 600 bouteilles', async () => {
    const r = await admin.rpc('enregistrer_approvisionnement', { p_cle: uuid(), p_items: articles(50, 0) });
    assert.match(r.reference, /^A-\d{4}-000001$/);
    assert.equal(await b.stock(), 600);
  });

  test('2 à 4. ventes de paquets, de bouteilles et mixte', async () => {
    assert.equal((await vente(3, 0, 13500)).total, '13500.00');
    assert.equal(await b.stock(), 564);
    await vente(0, 5, 2500);
    assert.equal(await b.stock(), 559);
    await vente(2, 3, 10500);
    assert.equal(await b.stock(), 532);
    assert.equal(await b.solde(caisse), '26500.00');
  });

  test('5 à 7 et 9. crédit de 20 000, acompte de 5 000, remboursements', async () => {
    const v = await credit(4, 4, 20000, 5000);
    assert.equal(v.reste, '15000.00');
    assert.equal(await b.solde(caisse), '31500.00'); // seul l'acompte entre en caisse
    const { id } = await dette(v.id);

    await admin.rpc('ouvrir_caisse', { p_currency: 'CDF' });
    const rembourser = (montant, devise = 'CDF') => admin.rpc('enregistrer_remboursement',
      { p_cle: uuid(), p_credit_id: id, p_currency: devise, p_amount: montant });
    const r = await rembourser(5000);
    assert.equal(r.reste, '10000.00');
    assert.notEqual(r.recu, v.recu);
    await sansEffet(() => rembourser(10001), 'remboursement_excessif');
    await sansEffet(() => rembourser(10, 'USD'), 'devise_differente');
    assert.equal((await rembourser(10000)).reste, '0.00');
    await sansEffet(() => rembourser(1), 'remboursement_excessif');
  });

  test('crédit sans acompte : aucune entrée en caisse ; crédit payé en totalité : aucune dette', async () => {
    const avant = await b.solde(caisse);
    const v = await credit(1, 0, 4500, null);
    assert.equal(await b.solde(caisse), avant);
    assert.equal((await dette(v.id)).remaining, '4500.00');
    assert.equal(await dette((await credit(1, 0, 4500, 4500)).id), undefined);
  });

  test('8. vente supérieure au stock : refus sans aucune trace', async () => {
    await sansEffet(() => vente(500, 0, 2250000), 'stock_insuffisant');
  });

  test('12. la même opération répétée n’est enregistrée qu’une fois', async () => {
    const cle = uuid();
    const premiere = await vente(1, 0, 4500, { p_cle: cle });
    const stock = await b.stock();
    assert.deepEqual(await vente(1, 0, 4500, { p_cle: cle }), premiere);
    assert.equal(await b.stock(), stock);
    await sansEffet(() => vente(2, 0, 9000, { p_cle: cle }), 'cle_reutilisee');
    await sansEffet(() => b.vendeur2.rpc('enregistrer_vente', { p_cle: cle, p_kind: 'cash', p_currency: 'CDF',
      p_items: articles(1, 0), p_expected_total: 4500 }), 'cle_reutilisee');
    await sansEffet(() => vente(1, 0, 4500, { p_cle: null }), 'cle_requise');
  });

  test('14. devises : USD refusé sans prix, puis séparé du FC', async () => {
    await sansEffet(() => vente(1, 0, 2, { p_currency: 'USD' }), 'prix_absent');
    await sansEffet(() => vente(1, 0, 2, { p_currency: 'EUR' }), 'devise_invalide');
    await admin.rpc('definir_prix', { p_product_id: b.produit, p_unit: 'pack', p_currency: 'USD', p_amount: 2.25 });
    await sansEffet(() => vente(1, 0, 2.25, { p_currency: 'USD' }), 'caisse_non_ouverte');
    const usd = (await vendeur.rpc('ouvrir_caisse', { p_currency: 'USD' })).account_id;
    const avant = await b.solde(caisse);
    await vente(3, 0, 6.75, { p_currency: 'USD' });
    assert.equal(await b.solde(usd), '6.75');
    assert.equal(await b.solde(caisse), avant);
    await sansEffet(() => admin.rpc('transferer_fonds', { p_cle: uuid(), p_from_account: caisse, p_to_account: usd,
      p_currency: 'CDF', p_amount: 100, p_reason: 'mélange' }), 'devise_differente');
  });

  test('un changement de prix n’affecte pas les ventes passées et bloque un total périmé', async () => {
    const v = await vente(1, 0, 4500);
    await admin.rpc('definir_prix', { p_product_id: b.produit, p_unit: 'pack', p_currency: 'CDF', p_amount: 5000 });
    await sansEffet(() => vente(1, 0, 4500), 'total_different');
    await vente(1, 0, 5000);
    const [ancienne] = await b.sql('select unit_price from public.sale_items where sale_id = $1', [v.id]);
    assert.equal(ancienne.unit_price, '4500.00');
    await admin.rpc('definir_prix', { p_product_id: b.produit, p_unit: 'pack', p_currency: 'CDF', p_amount: 4500 });
  });

  test('12 bouteilles restent au prix unitaire, sans conversion automatique', async () => {
    assert.equal((await vente(0, 12, 6000)).total, '6000.00');
  });

  test('entrées invalides refusées', async () => {
    const item = (o) => vente(0, 0, 4500, { p_items: [{ product_id: b.produit, ...o }] });
    for (const o of [{ packs: 0 }, { packs: -1 }, { packs: 1.5 }, { packs: 'x' }, { packs: 99999999 }, {}]) {
      await sansEffet(() => item(o), 'articles_invalides');
    }
    await sansEffet(() => vente(0, 0, 1, { p_items: [] }), 'articles_invalides');
    await sansEffet(() => vente(0, 0, 1, { p_items: [{ product_id: uuid(), packs: 1 }] }), 'articles_invalides');
    await sansEffet(() => vente(1, 0, 'NaN'), 'montant_invalide');
    await sansEffet(() => vente(1, 0, 4500.5), 'montant_invalide');
    await sansEffet(() => vente(1, 0, 4500, { p_paid: 4000 }), 'paiement_invalide');
    await sansEffet(() => credit(1, 0, 4500, 5000), 'paiement_invalide');
    await sansEffet(() => credit(1, 0, 4500, -1), 'montant_invalide');
    await sansEffet(() => vente(1, 0, 4500, { p_kind: 'credit' }), 'client_requis');
    await sansEffet(() => vente(1, 0, 4500, { p_kind: null }), 'type_invalide');
  });

  test('hors connexion : comptant seulement, heure déclarée conservée', async () => {
    const heure = new Date().toISOString();
    const v = await vente(1, 0, 4500, { p_sold_at: heure });
    const [ligne] = await b.sql('select offline, sold_at from public.sales where id = $1', [v.id]);
    assert.equal(ligne.offline, true);
    assert.equal(ligne.sold_at.toISOString(), heure);
    await sansEffet(() => vente(1, 0, 4500, { p_sold_at: heure, p_kind: 'credit', p_customer_id: client }), 'credit_hors_connexion');
    await sansEffet(() => vente(1, 0, 4500, { p_sold_at: '2020-01-01T10:00:00Z' }), 'prix_absent');
    await sansEffet(() => vente(1, 0, 4500, { p_sold_at: new Date(Date.now() + 36e5).toISOString() }), 'date_invalide');
  });

  test('annuler une vente à crédit partiellement remboursée rend stock et argent', async () => {
    const stock = await b.stock();
    const v = await credit(2, 0, 9000, 1000);
    const c = await dette(v.id);
    await admin.rpc('enregistrer_remboursement', { p_cle: uuid(), p_credit_id: c.id, p_currency: 'CDF', p_amount: 2000 });
    const avant = +(await b.solde(caisse));
    const annuler = (p = {}) => admin.rpc('annuler_vente', { p_cle: uuid(), p_sale_id: v.id, p_reason: 'Erreur de saisie', p_account_id: caisse, ...p });
    await sansEffet(() => annuler({ p_reason: ' ' }), 'motif_requis');
    await sansEffet(() => annuler({ p_account_id: null }), 'caisse_introuvable');
    assert.equal((await annuler()).rendu, '3000.00');
    assert.equal(await b.stock(), stock);
    assert.equal(+(await b.solde(caisse)), avant - 3000);
    assert.equal((await dette(v.id)).remaining, '0.00');
    await sansEffet(() => annuler(), 'deja_annule');
    await sansEffet(() => admin.rpc('enregistrer_remboursement', { p_cle: uuid(), p_credit_id: c.id, p_currency: 'CDF', p_amount: 1 }), 'credit_introuvable');
  });

  test('annuler un remboursement rétablit la dette', async () => {
    const v = await credit(1, 0, 4500, 0);
    const c = await dette(v.id);
    const r = await admin.rpc('enregistrer_remboursement', { p_cle: uuid(), p_credit_id: c.id, p_currency: 'CDF', p_amount: 4500 });
    const a = await admin.rpc('annuler_remboursement', { p_cle: uuid(), p_payment_id: r.id, p_reason: 'Mauvais client', p_account_id: caisse });
    assert.equal(a.reste, '4500.00');
  });

  test('approvisionnement payé, dépense, casse et leurs annulations', async () => {
    await sansEffet(() => admin.rpc('enregistrer_approvisionnement', { p_cle: uuid(), p_items: articles(1, 0), p_currency: 'CDF',
      p_total_cost: 3000, p_pay_from_account: principale }), 'caisse_insuffisante');
    await admin.rpc('mouvement_externe', { p_cle: uuid(), p_currency: 'CDF', p_amount: 100000, p_reason: 'Fonds de départ' });
    const stock = await b.stock();
    const a = await admin.rpc('enregistrer_approvisionnement', { p_cle: uuid(), p_items: articles(10, 0), p_currency: 'CDF',
      p_total_cost: 30000, p_pay_from_account: principale });
    assert.equal(await b.solde(principale), '70000.00');
    await admin.rpc('annuler_approvisionnement', { p_cle: uuid(), p_purchase_id: a.id, p_reason: 'Livraison refusée', p_account_id: principale });
    assert.equal(await b.solde(principale), '100000.00');
    assert.equal(await b.stock(), stock);

    const categorie = uuid();
    await admin.rpc('enregistrer_categorie_depense', { p_id: categorie, p_name: 'Transport' });
    const d = await admin.rpc('enregistrer_depense', { p_cle: uuid(), p_account_id: principale, p_category_id: categorie,
      p_label: 'Taxi', p_currency: 'CDF', p_amount: 5000 });
    assert.equal(await b.solde(principale), '95000.00');
    await admin.rpc('annuler_depense', { p_cle: uuid(), p_expense_id: d.id, p_reason: 'Doublon', p_account_id: principale });
    assert.equal(await b.solde(principale), '100000.00');

    const ajuster = (type, delta, motif = 'Bouteilles cassées') => admin.rpc('ajuster_stock',
      { p_cle: uuid(), p_product_id: b.produit, p_type: type, p_delta: delta, p_reason: motif });
    await ajuster('breakage', -2);
    assert.equal(await b.stock(), stock - 2);
    await ajuster('inventory', 2, 'Inventaire');
    await sansEffet(() => ajuster('loss', 5), 'ajustement_invalide');
    await sansEffet(() => ajuster('breakage', -2, ''), 'motif_requis');
    await sansEffet(() => ajuster('loss', -1000000), 'stock_insuffisant');
    await sansEffet(() => admin.rpc('enregistrer_approvisionnement', { p_cle: uuid(), p_items: articles(1, 3) }), 'articles_invalides');
  });

  test('inventaire : écart calculé, refusé si le stock a bougé', async () => {
    const stock = await b.stock();
    const inventorier = (compte, attendu, cle = uuid()) => admin.rpc('inventorier_stock',
      { p_cle: cle, p_product_id: b.produit, p_counted: compte, p_expected: attendu, p_reason: 'Inventaire mensuel' });
    assert.equal((await inventorier(stock - 3, stock)).ecart, -3);
    assert.equal(await b.stock(), stock - 3);
    await sansEffet(() => inventorier(stock, stock), 'stock_modifie');
    await sansEffet(() => inventorier(-1, stock - 3), 'quantite_invalide');
    assert.equal((await inventorier(stock - 3, stock - 3)).ecart, 0); // conforme : aucun mouvement
    assert.equal((await inventorier(stock, stock - 3)).ecart, 3);
  });

  test('fiche produit : création, taille figée, désactivation seulement sans stock', async () => {
    const id = uuid();
    const enregistrer = (p) => admin.rpc('enregistrer_produit', { p_id: id, p_name: 'Bidon', p_bottles_per_pack: 6, p_active: true, ...p });
    await enregistrer();
    await enregistrer(); // renvoi sans doublon
    await sansEffet(() => enregistrer({ p_bottles_per_pack: 12 }), 'paquet_fige');
    await sansEffet(() => enregistrer({ p_id: uuid(), p_name: 'american water' }), 'nom_existant');
    await sansEffet(() => enregistrer({ p_id: uuid(), p_name: 'Autre', p_bottles_per_pack: 0 }), 'paquet_invalide');
    await sansEffet(() => admin.rpc('enregistrer_produit', { p_id: b.produit, p_name: 'American Water', p_bottles_per_pack: 12, p_active: false }), 'stock_restant');
    await enregistrer({ p_active: false });
    await sansEffet(() => admin.rpc('enregistrer_approvisionnement', { p_cle: uuid(), p_items: [{ product_id: id, packs: 1 }] }), 'articles_invalides');
  });

  test('les soldes concordent avec les journaux et les références se suivent', async () => {
    assert.deepEqual(await b.anomalies(), []);
    for (const table of ['sales', 'payments', 'purchases', 'expenses']) {
      const refs = (await b.sql(`select right(reference, 6)::int n from public.${table} order by 1`)).map((l) => l.n);
      assert.deepEqual(refs, refs.map((_, i) => i + 1), table);
    }
  });
});
