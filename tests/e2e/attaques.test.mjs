// Textes malveillants et appels directs malformés : rien ne s'exécute, rien n'est révélé.
import test, { after, before, describe } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID as uuid } from 'node:crypto';
import { preparer } from '../outils/navigateur.mjs';

let essai, base;
const PIEGE = '"><img src=x onerror="window.pirate=1"><script>window.pirate=1</script>';

before(async () => { essai = await preparer(); ({ base } = essai); });
after(() => essai?.fermer());

describe('attaques', { concurrency: false }, () => {
  test('du HTML saisi dans tous les textes reste du texte, sur chaque page', async () => {
    const { admin, superAdmin, vendeur, produit } = base;
    const [client, categorie, fournisseur] = [uuid(), uuid(), uuid()];
    await admin.rpc('enregistrer_produit', { p_id: produit, p_name: PIEGE, p_bottles_per_pack: 12, p_active: true });
    await admin.rpc('enregistrer_client', { p_id: client, p_name: PIEGE, p_phone: '+243', p_address: PIEGE, p_notes: PIEGE });
    await admin.rpc('enregistrer_fournisseur', { p_id: fournisseur, p_name: PIEGE, p_phone: null, p_notes: PIEGE, p_active: true });
    await admin.rpc('enregistrer_categorie_depense', { p_id: categorie, p_name: PIEGE });
    await superAdmin.rpc('enregistrer_depot', { p_name: PIEGE, p_address: PIEGE, p_phone: '1', p_legal: PIEGE, p_footer: PIEGE });
    await superAdmin.rpc('modifier_compte', { p_user_id: vendeur.id, p_full_name: PIEGE, p_role: 'seller', p_active: true });
    await admin.rpc('enregistrer_approvisionnement', { p_cle: uuid(), p_items: [{ product_id: produit, packs: 9 }], p_supplier_id: fournisseur, p_notes: PIEGE });
    await admin.rpc('ajuster_stock', { p_cle: uuid(), p_product_id: produit, p_type: 'loss', p_delta: -1, p_reason: PIEGE });
    await admin.rpc('mouvement_externe', { p_cle: uuid(), p_currency: 'CDF', p_amount: 5000, p_reason: PIEGE });
    await admin.rpc('enregistrer_depense', { p_cle: uuid(), p_account_id: await base.principale('CDF'), p_category_id: categorie, p_label: PIEGE, p_currency: 'CDF', p_amount: 100 });
    await vendeur.rpc('ouvrir_caisse', { p_currency: 'CDF' });
    await vendeur.rpc('enregistrer_vente', { p_cle: uuid(), p_kind: 'credit', p_currency: 'CDF', p_customer_id: client, p_items: [{ product_id: produit, packs: 1 }], p_expected_total: 4500 });

    const { page, erreurs, fermer } = await essai.ouvrir();
    await essai.connecter(page, superAdmin);
    await essai.titre(page, 'Tableau de bord');
    const chemins = await page.locator('nav a').evaluateAll((l) => l.map((a) => a.getAttribute('href')));
    assert.ok(chemins.length >= 12, chemins.join());
    let vus = 0;
    for (const chemin of [...chemins, `#/clients/${client}`, '#/caisse/mouvements', '#/caisse/clotures']) {
      await page.evaluate((c) => { location.hash = c; }, chemin);
      await page.locator('main h1').waitFor();
      await page.waitForTimeout(250);
      vus += (await page.locator('main').innerText()).includes('onerror=') ? 1 : 0;
      assert.equal(await page.locator('img[src="x"], main script').count(), 0, chemin);
    }
    assert.ok(vus >= 7, `texte piégé affiché sur ${vus} pages`);
    assert.equal(await page.evaluate(() => window.pirate), undefined);
    assert.deepEqual(erreurs, []);
    await fermer();
  });

  test('chaque fonction de l’API appelée n’importe comment : refus clair, aucune écriture', async () => {
    const fonctions = await base.sql(`select p.proname as nom, array_agg(a.nom order by a.rang) as args, array_agg(format_type(p.proargtypes[a.rang - 1], null) order by a.rang) as types
      from pg_proc p left join lateral unnest(p.proargnames[1:p.pronargs]) with ordinality a (nom, rang) on true
      where p.pronamespace = 'public'::regnamespace group by p.oid, p.proname`);
    assert.ok(fonctions.length > 30);
    const photo = async () => (await base.sql(`select (select sum(balance) from public.cash_accounts) || '/' || (select sum(bottles) from public.stock_balances) || '/' ||
      (select count(*) from public.sales) || '/' || (select count(*) from public.payments) || '/' || (select count(*) from public.expenses) as p`))[0].p;
    const avant = await photo();
    const absurde = { uuid: uuid(), numeric: '-1e30', integer: -2147483648, date: '0001-01-01', boolean: null, 'timestamp with time zone': 'infinity', jsonb: { piege: [null] }, text: "x'; drop table public.sales; --" };
    const inattendues = [];
    for (const qui of [base.vendeur, base.admin]) {
      for (const f of fonctions) {
        for (const vide of [false, true]) {
          const args = Object.fromEntries((f.args ?? []).filter(Boolean).map((a, i) => [a, vide ? null : (f.types[i] === 'jsonb' ? JSON.stringify(absurde.jsonb) : absurde[f.types[i]])]));
          // Attendus : nos refus (P0001), droit absent (42501), valeur illisible (classe 22), champ obligatoire absent (23502).
          await qui.rpc(f.nom, args).catch((e) => { if (!/^(P0001|42501|23502|22...)$/.test(e.code)) inattendues.push(`${f.nom}${vide ? ' (vide)' : ''} ${e.code} ${e.message}`); });
        }
      }
    }
    assert.deepEqual(inattendues, []);
    assert.equal(await photo(), avant);
    assert.deepEqual(await base.anomalies(), []);
  });
});
