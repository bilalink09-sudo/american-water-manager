// Indicateurs financiers : chiffre d'affaires, encaissements et créances restent distincts.
import test, { after, before, describe } from 'node:test';
import assert from 'node:assert/strict';
import { creerBase, refus, uuid } from '../outils/base.mjs';

let b, admin, vendeur, superAdmin, client, principale, jour;
const vendre = (qui, plus) => qui.rpc('enregistrer_vente', { p_cle: uuid(), p_kind: 'cash', p_currency: 'CDF', ...plus });
const articles = (packs, bottles = 0) => [{ product_id: b.produit, packs, bottles }];
const rapport = (du = jour, au = jour) => admin.rpc('rapport_activite', { p_du: du, p_au: au });

before(async () => {
  b = await creerBase();
  ({ admin, vendeur, superAdmin } = b);
  principale = await b.principale('CDF');
  jour = (await b.sql("select ((now() at time zone 'Africa/Kinshasa')::date)::text j"))[0].j;
  client = uuid();
  await admin.rpc('enregistrer_client', { p_id: client, p_name: 'Client' });
  await admin.rpc('definir_prix', { p_product_id: b.produit, p_unit: 'pack', p_currency: 'USD', p_amount: 2.5 });
  await admin.rpc('enregistrer_approvisionnement', { p_cle: uuid(), p_items: [{ product_id: b.produit, packs: 50 }], p_currency: 'CDF', p_total_cost: 150000 });
  await admin.rpc('enregistrer_approvisionnement', { p_cle: uuid(), p_items: [{ product_id: b.produit, packs: 1 }] });
  for (const d of ['CDF', 'USD']) await vendeur.rpc('ouvrir_caisse', { p_currency: d });
});
after(() => b?.fermer());

describe('rapports et correction de caisse', { concurrency: false }, () => {
  test('ventes, crédit, remboursement et annulation : chaque indicateur à sa place', async () => {
    await vendre(vendeur, { p_items: articles(2, 3), p_expected_total: 10500 });
    const credit = await vendre(vendeur, { p_kind: 'credit', p_customer_id: client, p_items: articles(4, 4), p_expected_total: 20000, p_paid: 5000, p_due_date: '2020-01-01' });
    await vendre(vendeur, { p_currency: 'USD', p_items: articles(2), p_expected_total: 5 });
    const annulee = await vendre(vendeur, { p_items: articles(1), p_expected_total: 4500 });
    const [{ account_id: caisse }] = await b.sql("select account_id from public.cash_sessions where currency = 'CDF'");
    await admin.rpc('annuler_vente', { p_cle: uuid(), p_sale_id: annulee.id, p_reason: 'Erreur', p_account_id: caisse });
    await admin.rpc('ouvrir_caisse', { p_currency: 'CDF' });
    const [{ id }] = await b.sql('select id from public.credits where sale_id = $1', [credit.id]);
    await admin.rpc('enregistrer_remboursement', { p_cle: uuid(), p_credit_id: id, p_currency: 'CDF', p_amount: 6000 });

    const r = await rapport();
    assert.deepEqual(r.ventes, [
      { devise: 'CDF', nombre: 2, montant: '30500.00', paye: '15500.00', a_credit: '15000.00', moyenne: '15250' },
      { devise: 'USD', nombre: 1, montant: '5.00', paye: '5.00', a_credit: '0.00', moyenne: '5.00' }]);
    assert.deepEqual(r.annulees, [{ devise: 'CDF', nombre: 1, montant: '4500.00' }]);
    assert.deepEqual(r.encaissements.map((e) => [e.devise, e.montant, e.a_la_vente, e.remboursements]),
      [['CDF', '21500.00', '15500.00', '6000.00'], ['USD', '5.00', '5.00', '0.00']]);
    assert.deepEqual(r.creances, [{ devise: 'CDF', nombre: 1, clients: 1, reste: '9000.00', en_retard: '9000.00' }]);
    assert.deepEqual(r.remboursements, [{ id: client, client: 'Client', devise: 'CDF', nombre: 1, montant: '6000.00' }]);
    assert.deepEqual(r.evolution, [{ debut: jour, devise: 'CDF', ventes: 2, montant: '30500.00', encaisse: '21500.00' }, { debut: jour, devise: 'USD', ventes: 1, montant: '5.00', encaisse: '5.00' }]);
    assert.deepEqual(r.par_produit.map((p) => [p.devise, p.paquets, p.unites, p.bouteilles, p.montant]), [['CDF', 6, 7, 79, '30500.00'], ['USD', 2, 0, 24, '5.00']]);
    assert.equal(r.par_vendeur.length, 2);
    assert.ok(!JSON.stringify(r).match(/benefice|marge/i));
  });

  test('stock, approvisionnements, dépenses et clôtures', async () => {
    const categorie = uuid();
    await admin.rpc('enregistrer_categorie_depense', { p_id: categorie, p_name: 'Transport' });
    await admin.rpc('mouvement_externe', { p_cle: uuid(), p_currency: 'CDF', p_amount: 10000, p_reason: 'Départ' });
    await admin.rpc('enregistrer_depense', { p_cle: uuid(), p_account_id: principale, p_category_id: categorie, p_label: 'Taxi', p_currency: 'CDF', p_amount: 1500 });
    await admin.rpc('ajuster_stock', { p_cle: uuid(), p_product_id: b.produit, p_type: 'breakage', p_delta: -2, p_reason: 'Casse' });
    const [s] = await b.sql("select id from public.cash_sessions where currency = 'CDF' and user_id = $1", [vendeur.id]);
    await vendeur.rpc('compter_caisse', { p_session_id: s.id, p_counted: 15000, p_notes: 'Manque 500' });
    await admin.rpc('valider_cloture', { p_cle: uuid(), p_session_id: s.id, p_expected_theoretical: 15500 });
    const r = await rapport();
    assert.deepEqual(r.depenses, [{ devise: 'CDF', categorie: 'Transport', nombre: 1, montant: '1500.00' }]);
    assert.deepEqual(r.approvisionnements.map((a) => [a.nombre, a.paquets, a.bouteilles]), [[2, 51, 612]]);
    assert.deepEqual([r.couts, r.sans_cout], [[{ devise: 'CDF', nombre: 1, montant: '150000.00' }], 1]);
    assert.deepEqual(r.stock, [{ produit: 'American Water', par_paquet: 12, debut: 0, recu: 612, vendu: -103, bonus: 0, perdu: -2, inventaire: 0, fin: await b.stock() }]);
    assert.deepEqual(r.clotures, [{ devise: 'CDF', nombre: 1, theorique: '15500.00', compte: '15000.00', manquants: '-500.00', excedents: '0.00', verse: '15000.00' }]);
  });

  test('périodes : bornes à minuit à Kinshasa, regroupement par mois, saisies refusées', async () => {
    await b.sql('alter table public.sales disable trigger user');
    await b.sql("update public.sales set sold_at = '2026-01-31 22:59:59+00' where currency = 'USD'"); // 23 h 59 à Kinshasa
    assert.equal((await rapport('2026-01-31', '2026-01-31')).ventes.length, 1);
    assert.equal((await rapport('2026-02-01', '2026-02-01')).ventes.length, 0);
    await b.sql("update public.sales set sold_at = '2026-01-31 23:00:00+00' where currency = 'USD'"); // minuit
    assert.equal((await rapport('2026-01-31', '2026-01-31')).ventes.length, 0);
    const an = await rapport('2026-01-01', '2026-06-30');
    assert.deepEqual([an.pas, an.evolution.map((e) => [e.debut, e.montant])], ['mois', [['2026-02-01', '5.00']]]);
    await b.sql('alter table public.sales enable trigger user');
    const vide = await rapport('2020-01-01', '2020-01-02');
    assert.deepEqual([vide.ventes, vide.encaissements, vide.stock[0].fin], [[], [], 0]);
    for (const [du, au] of [[null, jour], [jour, null], ['2026-02-01', '2026-01-01'], ['-infinity', jour]]) await assert.rejects(rapport(du, au), refus('periode_invalide'));
  });

  test('correction de caisse : super administrateur seul, dernier contrôle, une seule fois', async () => {
    const solde = async () => +(await b.solde(principale));
    const depart = await solde();
    const controler = async (ecart) => (await admin.rpc('controler_caisse_principale', { p_cle: uuid(), p_currency: 'CDF', p_expected_theoretical: await solde(), p_counted: await solde() + ecart, p_notes: 'Constat' })).id;
    const corriger = (id, qui = superAdmin, cle = uuid()) => qui.rpc('corriger_caisse_principale', { p_cle: cle, p_control_id: id, p_reason: 'Accord du propriétaire' });
    const [ancien, juste, dernier] = [await controler(-500), await controler(0), await controler(-700)];
    for (const u of [admin, vendeur]) await assert.rejects(corriger(dernier, u), refus('acces_refuse'));
    await assert.rejects(corriger(ancien), refus('controle_depasse'));
    await assert.rejects(corriger(juste), refus('aucun_ecart'));
    await assert.rejects(corriger(uuid()), refus('controle_introuvable'));
    // De l'argent entré après le contrôle n'est pas perdu : seul l'écart est appliqué.
    await admin.rpc('mouvement_externe', { p_cle: uuid(), p_currency: 'CDF', p_amount: 1000, p_reason: 'Apport' });
    const cle = uuid();
    const r = await corriger(dernier, superAdmin, cle);
    assert.deepEqual(await corriger(dernier, superAdmin, cle), r);
    assert.equal(await solde(), depart + 300);
    await assert.rejects(corriger(dernier), refus('deja_corrige'));
    const [a] = await b.sql("select * from public.audit_logs where action = 'caisse.correction'");
    assert.deepEqual([a.user_id, a.details.montant, a.details.motif], [superAdmin.id, '-700.00', 'Accord du propriétaire']);
    await assert.rejects(b.sql('delete from public.cash_corrections'));
    // Deux corrections simultanées : une seule passe.
    const autre = await controler(-100);
    const essais = await Promise.allSettled([corriger(autre), corriger(autre), corriger(autre)]);
    assert.equal(essais.filter((e) => e.status === 'fulfilled').length, 1);
    assert.equal(await solde(), depart + 200);
    assert.deepEqual(await b.anomalies(), []);
  });
});
