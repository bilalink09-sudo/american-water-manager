// Sessions, clôtures, écarts, réouverture, change.
import test, { after, before, describe } from 'node:test';
import assert from 'node:assert/strict';
import { creerBase, refus, uuid } from '../outils/base.mjs';

let b, admin, vendeur, superAdmin, principale, session, compte;
const vendre = (qui = vendeur, plus = {}) => qui.rpc('enregistrer_vente', { p_cle: uuid(), p_kind: 'cash', p_currency: 'CDF',
  p_items: [{ product_id: b.produit, packs: 1 }], p_expected_total: 4500, ...plus });
const valider = (theorique, plus = {}) => admin.rpc('valider_cloture',
  { p_cle: uuid(), p_session_id: session, p_expected_theoretical: theorique, ...plus });
const compter = (montant, notes = null) => vendeur.rpc('compter_caisse', { p_session_id: session, p_counted: montant, p_notes: notes });
const etat = async () => (await b.sql('select * from public.cash_sessions where id = $1', [session]))[0];

before(async () => {
  b = await creerBase();
  ({ admin, vendeur, superAdmin } = b);
  principale = await b.principale('CDF');
  await admin.rpc('enregistrer_approvisionnement', { p_cle: uuid(), p_items: [{ product_id: b.produit, packs: 100 }] });
  await admin.rpc('mouvement_externe', { p_cle: uuid(), p_currency: 'CDF', p_amount: 50000, p_reason: 'Fonds de départ' });
});
after(() => b?.fermer());

describe('caisse', { concurrency: false }, () => {
  test('pas de vente encaissée sans caisse ouverte ; ouvrir deux fois ne crée qu’une session', async () => {
    await assert.rejects(vendre(), refus('caisse_non_ouverte'));
    const r = await vendeur.rpc('ouvrir_caisse', { p_currency: 'CDF' });
    ({ session_id: session, account_id: compte } = r);
    assert.deepEqual(await vendeur.rpc('ouvrir_caisse', { p_currency: 'CDF' }), r);
  });

  test('fonds de caisse remis par transfert traçable', async () => {
    await admin.rpc('transferer_fonds', { p_cle: uuid(), p_from_account: principale, p_to_account: compte, p_currency: 'CDF', p_amount: 10000, p_reason: 'Fonds de caisse' });
    assert.equal(await b.solde(compte), '10000.00');
    assert.equal(await b.solde(principale), '40000.00');
  });

  test('une caisse comptée est figée, et le comptage peut être renvoyé', async () => {
    await vendre();
    await compter(14500);
    await assert.rejects(vendre(), refus('caisse_non_ouverte'));
    await assert.rejects(compter(14500), refus('etat_caisse'));
    await assert.rejects(vendeur.rpc('ouvrir_caisse', { p_currency: 'CDF' }), refus('cloture_en_attente'));
    await admin.rpc('renvoyer_comptage', { p_session_id: session, p_reason: 'À recompter' });
    assert.equal((await etat()).status, 'open');
  });

  test('13. clôture avec écart : calculé, justifié, conservé', async () => {
    await compter(14000);
    await assert.rejects(valider(14500), refus('ecart_a_justifier'));
    await assert.rejects(valider(14000), refus('solde_different'));
    await assert.rejects(valider(14500, { p_notes: 'x', p_float_left: 14001 }), refus('montant_invalide'));
    const r = await valider(14500, { p_notes: 'Monnaie mal rendue', p_float_left: 2000 });
    assert.equal(r.ecart, '-500.00');
    assert.equal(r.verse, '12000.00');
    assert.equal(await b.solde(compte), '2000.00');
    assert.equal(await b.solde(principale), '52000.00');
    const [c] = await b.sql('select * from public.cash_closings');
    assert.equal(c.gap, '-500.00');
    assert.equal(c.counted_by, vendeur.id);
    assert.equal(c.validated_by, admin.id);
    assert.deepEqual(await b.anomalies(), []);
  });

  test('réouverture : super administrateur seul, auditée, puis nouvelle clôture', async () => {
    const rouvrir = (qui) => qui.rpc('rouvrir_caisse', { p_cle: uuid(), p_session_id: session, p_reason: 'Vente oubliée' });
    await assert.rejects(rouvrir(admin), refus('acces_refuse'));
    await rouvrir(superAdmin);
    assert.equal(await b.solde(compte), '14500.00');
    assert.equal(await b.solde(principale), '40000.00');
    const [a] = await b.sql("select * from public.audit_logs where action = 'caisse.reouverture'");
    assert.equal(a.user_id, superAdmin.id);
    assert.equal(a.details.motif, 'Vente oubliée');
    await vendre();
    await compter(19000);
    await valider(19000);
    assert.equal((await b.sql('select * from public.cash_closings')).length, 2);
    await vendeur.rpc('ouvrir_caisse', { p_currency: 'CDF' });
    await assert.rejects(rouvrir(superAdmin), refus('session_suivante'));
    assert.deepEqual(await b.anomalies(), []);
  });

  test('une caisse de la veille non clôturée bloque ventes et ouverture', async () => {
    const { session_id: id } = await b.vendeur2.rpc('ouvrir_caisse', { p_currency: 'CDF' });
    await b.sql("update public.cash_sessions set business_date = business_date - 1, opened_at = opened_at - interval '1 day' where id = $1", [id]);
    await assert.rejects(vendre(b.vendeur2), refus('cloture_en_retard'));
    await assert.rejects(b.vendeur2.rpc('ouvrir_caisse', { p_currency: 'CDF' }), refus('cloture_en_retard'));
    await assert.rejects(b.vendeur2.rpc('ouvrir_caisse', { p_currency: 'USD' }), refus('cloture_en_retard'));
    // Une vente faite hier hors connexion rejoint encore la caisse d'hier.
    await b.sql("alter table public.price_history disable trigger all; update public.price_history set valid_from = now() - interval '3 days'; alter table public.price_history enable trigger all");
    const hier = new Date(Date.now() - 864e5 + 6e4);
    const v = await vendre(b.vendeur2, { p_sold_at: hier.toISOString() });
    const [m] = await b.sql('select session_id from public.cash_movements where sale_id = $1', [v.id]);
    assert.equal(m.session_id, id);
    await b.vendeur2.rpc('compter_caisse', { p_session_id: id, p_counted: 4500 });
    await admin.rpc('valider_cloture', { p_cle: uuid(), p_session_id: id, p_expected_theoretical: 4500 });
    await b.vendeur2.rpc('ouvrir_caisse', { p_currency: 'CDF' });
    await vendre(b.vendeur2);
  });

  test('résumé de session : ouverture + mouvements = solde ; un vendeur ne voit que les siennes', async () => {
    const { session_id: id, account_id: a } = await vendeur.rpc('ouvrir_caisse', { p_currency: 'CDF' });
    await vendre();
    const r = await vendeur.rpc('resumer_session', { p_session_id: id });
    assert.equal(r.solde, await b.solde(a));
    assert.deepEqual(r.mouvements, [{ type: 'sale', nombre: 1, montant: '4500.00' }]);
    assert.equal(await b.vendeur2.rpc('resumer_session', { p_session_id: id }), null);
    assert.deepEqual(await admin.rpc('resumer_session', { p_session_id: id }), r);
  });

  test('contrôle de la caisse principale : écart constaté et expliqué, solde inchangé', async () => {
    const solde = await b.solde(principale);
    const controler = (plus) => admin.rpc('controler_caisse_principale', { p_cle: uuid(), p_currency: 'CDF', p_expected_theoretical: solde, p_counted: +solde - 500, p_notes: 'Billet manquant', ...plus });
    await assert.rejects(controler({ p_notes: ' ' }), refus('ecart_a_justifier'));
    await assert.rejects(controler({ p_expected_theoretical: 1 }), refus('solde_different'));
    await assert.rejects(controler({ p_counted: -1 }), refus('montant_invalide'));
    await assert.rejects(controler({ p_counted: null }));
    const cle = uuid();
    const r = await controler({ p_cle: cle });
    assert.equal(r.ecart, '-500.00');
    assert.deepEqual(await controler({ p_cle: cle }), r);
    assert.equal((await controler({ p_counted: solde, p_notes: null })).ecart, '0.00');
    assert.equal(await b.solde(principale), solde);
    assert.equal((await admin.lire('select * from public.cash_controls')).length, 2);
    assert.deepEqual(await vendeur.lire('select * from public.cash_controls'), []);
    await assert.rejects(b.sql('delete from public.cash_controls'));
    await assert.rejects(b.sql('update public.cash_controls set counted_amount = 0'));
  });

  test('dépenses résumées par période, devise et catégorie, sans les annulées', async () => {
    const [transport, loyer] = [uuid(), uuid()];
    await admin.rpc('enregistrer_categorie_depense', { p_id: transport, p_name: 'Transport' });
    await admin.rpc('enregistrer_categorie_depense', { p_id: loyer, p_name: 'Loyer' });
    await admin.rpc('mouvement_externe', { p_cle: uuid(), p_currency: 'USD', p_amount: 20, p_reason: 'Fonds de départ' });
    const depenser = async (cat, devise, montant, date) => admin.rpc('enregistrer_depense', { p_cle: uuid(), p_account_id: await b.principale(devise),
      p_category_id: cat, p_label: 'Essai', p_currency: devise, p_amount: montant, p_expense_date: date });
    await depenser(transport, 'CDF', 1000, '2026-01-10');
    await depenser(transport, 'CDF', 500, '2026-01-31');
    await depenser(loyer, 'USD', 7.5, '2026-01-15');
    const erreur = await depenser(loyer, 'CDF', 900, '2026-01-15');
    await admin.rpc('annuler_depense', { p_cle: uuid(), p_expense_id: erreur.id, p_reason: 'Doublon', p_account_id: principale });
    const resumer = (args) => admin.rpc('resumer_depenses', args);
    const t = { devise: 'CDF', categorie: 'Transport', nombre: 2, montant: '1500.00' };
    const l = { devise: 'USD', categorie: 'Loyer', nombre: 1, montant: '7.50' };
    assert.deepEqual(await resumer({ p_du: '2026-01-01', p_au: '2026-01-31' }), [t, l]);
    assert.deepEqual(await resumer({ p_au: '2026-01-14' }), [{ ...t, nombre: 1, montant: '1000.00' }]);
    assert.deepEqual(await resumer({ p_currency: 'USD' }), [l]);
    assert.deepEqual(await resumer({ p_category_id: transport }), [t]);
    await admin.rpc('mouvement_externe', { p_cle: uuid(), p_currency: 'USD', p_amount: -12.5, p_reason: 'Retour à zéro' });
    assert.deepEqual(await b.anomalies(), []);
  });

  test('change explicite, dans les deux sens, montant calculé par le serveur', async () => {
    const usd = await b.principale('USD');
    const changer = (de, vers, devise, montant, taux) => admin.rpc('enregistrer_change', { p_cle: uuid(), p_from_account: de,
      p_to_account: vers, p_from_currency: devise, p_from_amount: montant, p_rate: taux });
    const avant = +(await b.solde(principale));
    const r = await changer(principale, usd, 'CDF', 28000, 2800);
    assert.equal(r.converti, '10.00');
    assert.equal(+(await b.solde(principale)), avant - 28000);
    assert.equal((await changer(usd, principale, 'USD', 4.5, 2750.5)).converti, '12377.00');
    assert.equal(await b.solde(usd), '5.50');
    await assert.rejects(changer(usd, principale, 'CDF', 1000, 2800), refus('devise_differente'));
    await assert.rejects(changer(principale, principale, 'CDF', 1000, 2800), refus('caisses_identiques'));
    await assert.rejects(changer(principale, usd, 'CDF', 1, 2800), refus('montant_invalide'));
    for (const taux of [0, -1, 'NaN', null]) await assert.rejects(changer(principale, usd, 'CDF', 1000, taux), refus('taux_invalide'));
    await assert.rejects(admin.rpc('mouvement_externe', { p_cle: uuid(), p_currency: 'USD', p_amount: -6, p_reason: 'Banque' }), refus('caisse_insuffisante'));
    assert.deepEqual(await b.anomalies(), []);
  });
});
