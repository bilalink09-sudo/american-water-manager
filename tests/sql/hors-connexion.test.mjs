// Ventes différées : aucun doublon, refus conservés, résolution par un responsable.
import test, { after, before, describe } from 'node:test';
import assert from 'node:assert/strict';
import { creerBase, refus, uuid } from '../outils/base.mjs';

let b, admin, vendeur, vendeur2, superAdmin;
const iso = (decalage = 0) => new Date(Date.now() + decalage).toISOString();
const articles = (packs, bottles = 0) => [{ product_id: b.produit, packs, bottles }];
const vente = (packs, plus = {}) => ({ p_cle: uuid(), p_currency: 'CDF', p_items: articles(packs), p_expected_total: String(packs * 4500), p_customer_id: null, p_sold_at: iso(), ...plus });
const envoyer = (v, qui = vendeur) => qui.rpc('synchroniser_vente', v);
const resoudre = (id, decision, motif = null, qui = admin, cle = uuid()) => qui.rpc('resoudre_vente_refusee', { p_cle: cle, p_id: id, p_decision: decision, p_reason: motif });
const refusee = async (id) => (await b.sql('select * from public.refused_sales where id = $1', [id]))[0];
const nombre = async () => (await b.sql('select count(*)::int n from public.sales'))[0].n;
const caisse = async (u) => +(await b.sql("select balance from public.cash_accounts where user_id = $1 and currency = 'CDF'", [u.id]))[0].balance;

before(async () => {
  b = await creerBase();
  ({ admin, vendeur, vendeur2, superAdmin } = b);
  await admin.rpc('enregistrer_approvisionnement', { p_cle: uuid(), p_items: [{ product_id: b.produit, packs: 10 }] });
  for (const u of [vendeur, vendeur2]) await u.rpc('ouvrir_caisse', { p_currency: 'CDF' });
});
after(() => b?.fermer());

describe('ventes hors connexion', { concurrency: false }, () => {
  test('envoi répété ou simultané : une seule vente, marquée hors connexion', async () => {
    const v = vente(2);
    const essais = await Promise.all([1, 2, 3, 4].map(() => envoyer(v)));
    for (const e of essais) assert.deepEqual(e, essais[0]);
    assert.equal(essais[0].etat, 'enregistree');
    assert.deepEqual([await nombre(), await b.stock(), await caisse(vendeur)], [1, 96, 9000]);
    const [s] = await b.sql('select offline, sold_at from public.sales');
    assert.deepEqual([s.offline, s.sold_at.toISOString()], [true, v.p_sold_at]);
  });

  test('vente envoyée en ligne dont la réponse s’est perdue : retrouvée, jamais recomptée', async () => {
    const v = vente(1);
    const r = await vendeur.rpc('enregistrer_vente', { ...v, p_sold_at: null, p_kind: 'cash', p_paid: null, p_due_date: null });
    const avant = await nombre();
    const s = await envoyer(v);
    assert.deepEqual([s.etat, s.reference, await nombre()], ['enregistree', r.reference, avant]);
    // La même clé avec un autre contenu, ou par une autre personne, ne récupère rien.
    await assert.rejects(envoyer({ ...v, p_items: articles(2), p_expected_total: '9000' }), refus('cle_reutilisee'));
    await assert.rejects(envoyer(v, vendeur2), refus('cle_reutilisee'));
    assert.deepEqual(await admin.lire('select * from public.refused_sales'), []);
    assert.equal(await nombre(), avant);
  });

  test('stock insuffisant : rien n’est écrit, le refus est visible, puis un responsable enregistre', async () => {
    const [stock, argent, n] = [await b.stock(), await caisse(vendeur), await nombre()];
    const v = vente(9);
    const r = await envoyer(v);
    assert.deepEqual([r.etat, r.code], ['refusee', 'stock_insuffisant']);
    await envoyer(v); // un nouvel essai ne crée pas un second refus
    assert.deepEqual([await b.stock(), await caisse(vendeur), await nombre()], [stock, argent, n]);
    assert.equal((await b.sql("select count(*)::int n from public.audit_logs where action = 'vente.refus' and entity_id = $1", [v.p_cle]))[0].n, 1);
    assert.equal((await vendeur.lire('select * from public.refused_sales')).length, 1);
    assert.equal((await vendeur2.lire('select * from public.refused_sales')).length, 0);
    await assert.rejects(envoyer({ ...v, p_expected_total: '100' }), refus('cle_reutilisee'));
    await assert.rejects(resoudre(v.p_cle, 'recorded', null, vendeur), refus('acces_refuse'));
    await assert.rejects(resoudre(v.p_cle, 'recorded'), refus('stock_insuffisant'));
    assert.equal((await refusee(v.p_cle)).resolved_at, null);

    await admin.rpc('enregistrer_approvisionnement', { p_cle: uuid(), p_items: [{ product_id: b.produit, packs: 20 }] });
    const cle = uuid();
    const fait = await resoudre(v.p_cle, 'recorded', null, admin, cle);
    assert.deepEqual(await resoudre(v.p_cle, 'recorded', null, admin, cle), fait);
    const [s] = await b.sql('select * from public.sales where id = $1', [fait.id]);
    assert.deepEqual([s.sold_by, s.offline, await caisse(vendeur)], [vendeur.id, true, argent + 40500]);
    assert.equal((await envoyer(v)).reference, fait.reference); // l'appareil apprend le résultat
    assert.equal(await nombre(), n + 1);
    await assert.rejects(resoudre(v.p_cle, 'dismissed', 'Trop tard'), refus('deja_resolu'));
  });

  test('refus écarté avec un motif : la vente ne peut plus revenir', async () => {
    const v = vente(1, { p_expected_total: '4000' });
    assert.equal((await envoyer(v)).code, 'total_different'); // le prix de l'appareil n'est jamais cru
    await assert.rejects(resoudre(v.p_cle, 'dismissed', ' '), refus('motif_requis'));
    await assert.rejects(resoudre(v.p_cle, 'autre', 'x'), refus('decision_invalide'));
    await resoudre(v.p_cle, 'dismissed', 'Ressaisie au bon prix');
    const n = await nombre();
    assert.deepEqual(await envoyer(v), { etat: 'ecartee', message: 'Ressaisie au bon prix' });
    assert.equal(await nombre(), n);
    const [a] = await b.sql("select * from public.audit_logs where action = 'vente.refus_ecarte'");
    assert.deepEqual([a.user_id, a.details.motif], [admin.id, 'Ressaisie au bon prix']);
    await assert.rejects(b.sql('delete from public.refused_sales'));
    await assert.rejects(b.sql("update public.refused_sales set expected_total = 1"));
  });

  test('résolution et envoi simultanés : une seule vente', async () => {
    const v = vente(30);
    assert.equal((await envoyer(v)).etat, 'refusee');
    await admin.rpc('enregistrer_approvisionnement', { p_cle: uuid(), p_items: [{ product_id: b.produit, packs: 30 }] });
    const n = await nombre();
    await Promise.allSettled([envoyer(v), resoudre(v.p_cle, 'recorded'), envoyer(v), resoudre(v.p_cle, 'recorded', null, superAdmin)]);
    assert.equal(await nombre(), n + 1);
    assert.equal((await refusee(v.p_cle)).decision, 'recorded');
  });

  test('clôture impossible tant qu’un refus de la journée attend ; caisse comptée puis renvoyée', async () => {
    const [{ id }] = await b.sql("select id from public.cash_sessions where user_id = $1 and status = 'open'", [vendeur2.id]);
    await vendeur2.rpc('compter_caisse', { p_session_id: id, p_counted: 4500, p_notes: 'Vente en attente' });
    const v = vente(1);
    assert.equal((await envoyer(v, vendeur2)).code, 'caisse_non_ouverte');
    await assert.rejects(admin.rpc('valider_cloture', { p_cle: uuid(), p_session_id: id, p_expected_theoretical: 0 }), refus('ventes_a_resoudre'));
    await admin.rpc('renvoyer_comptage', { p_session_id: id, p_reason: 'Vente à enregistrer' });
    await resoudre(v.p_cle, 'recorded');
    await vendeur2.rpc('compter_caisse', { p_session_id: id, p_counted: 4500 });
    await admin.rpc('valider_cloture', { p_cle: uuid(), p_session_id: id, p_expected_theoretical: 4500 });
  });

  test('horloge, saisies invalides et compte désactivé', async () => {
    assert.equal((await envoyer(vente(1, { p_sold_at: iso(36e5) }))).code, 'date_invalide');
    for (const plus of [{ p_cle: null }, { p_sold_at: null }, { p_sold_at: 'infinity' }]) await assert.rejects(envoyer(vente(1, plus)), (e) => e.code === 'P0001');
    await assert.rejects(envoyer(vente(1, { p_currency: 'EUR' })), refus('devise_invalide'));
    assert.ok(Math.abs(new Date((await vendeur.rpc('ma_session')).heure) - Date.now()) < 5000);
    const ancien = await b.creer('seller');
    await superAdmin.rpc('modifier_compte', { p_user_id: ancien.id, p_full_name: 'Ancien', p_role: 'seller', p_active: false });
    await assert.rejects(envoyer(vente(1), ancien), refus('acces_refuse'));
    assert.deepEqual(await b.anomalies(), []);
  });
});
