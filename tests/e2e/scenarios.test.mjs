// Les 14 scénarios obligatoires du cahier des charges, à la suite, sur un seul dépôt et depuis l'écran.
import test, { after, before, describe } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID as uuid } from 'node:crypto';
import { normaliser, preparer } from '../outils/navigateur.mjs';

let essai, base, responsable, vendeur, autreVendeur, titre, carte;
const pages = [];
const cliquer = (zone, nom) => zone.getByRole('button', { name: nom, exact: true }).click();
const texte = async (zone) => normaliser(await zone.innerText());
const dialogue = async (page, nom) => { const d = page.getByRole('dialog', { name: nom }); await d.waitFor(); return d; };
const succes = (page, contenu) => page.locator('main .message.succes').filter({ hasText: contenu }).waitFor();
const caisse = async (u) => Number((await base.sql("select balance from public.cash_accounts where user_id = $1 and currency = 'CDF'", [u.id]))[0].balance);
const nombre = async (table) => (await base.sql(`select count(*)::int as n from public.${table}`))[0].n;
const etat = async () => [await base.stock(), await caisse(base.vendeur)];

async function entrer(utilisateur) {
  const o = await essai.ouvrir();
  await essai.connecter(o.page, utilisateur);
  await titre(o.page, 'Tableau de bord');
  pages.push(o);
  return o.page;
}
async function aller(page, nom) {
  await page.getByRole('link', { name: nom, exact: true }).click();
  await titre(page, nom);
}
async function preparerVente(page, paquets, bouteilles = 0) {
  await page.getByLabel('Paquets', { exact: true }).fill(String(paquets || ''));
  await page.getByLabel('Bouteilles', { exact: true }).fill(String(bouteilles || ''));
  await cliquer(page, 'Vérifier la vente');
  return dialogue(page, 'Confirmer la vente');
}
async function lireRecu(page) {
  const d = await dialogue(page, 'Reçu');
  await d.locator('.recu').waitFor();
  const contenu = await texte(d.locator('.recu'));
  await cliquer(d, 'Fermer');
  return contenu;
}
async function vendre(page, paquets, bouteilles) {
  await cliquer(await preparerVente(page, paquets, bouteilles), 'Encaisser et enregistrer');
  return lireRecu(page);
}
async function rembourser(page, montant) {
  await cliquer(page, 'Encaisser');
  const d = await dialogue(page, 'Encaisser un remboursement');
  await d.getByLabel('Montant reçu').fill(montant);
  await cliquer(d, 'Enregistrer le remboursement');
  return d;
}

before(async () => {
  essai = await preparer();
  ({ base, titre, carte } = essai);
  for (const u of [base.admin, base.vendeur, base.vendeur2]) await u.rpc('ouvrir_caisse', { p_currency: 'CDF' });
  [responsable, vendeur, autreVendeur] = await Promise.all([entrer(base.admin), entrer(base.vendeur), entrer(base.vendeur2)]);
});
after(() => essai?.fermer());

describe('scénarios obligatoires', { concurrency: false }, () => {
  test('1. réception de 50 paquets : +600 bouteilles', async () => {
    await aller(responsable, 'Approvisionnements');
    await responsable.getByLabel('Nombre de paquets reçus').fill('50');
    await cliquer(responsable, 'Vérifier la réception');
    await cliquer(responsable.locator('dialog[open]'), 'Enregistrer la réception');
    await succes(responsable, 'Réception enregistrée');
    assert.equal(await base.stock(), 600);
  });

  test('2. vente de 3 paquets : −36 bouteilles, 13 500 FC', async () => {
    await aller(vendeur, 'Ventes');
    assert.match(await vendre(vendeur, 3), /3 paquets × 4 500 FC[^]*Total\s+13 500 FC/);
    assert.deepEqual(await etat(), [564, 13500]);
  });

  test('3. vente de 5 bouteilles : −5 bouteilles, 2 500 FC', async () => {
    assert.match(await vendre(vendeur, 0, 5), /5 bouteilles × 500 FC[^]*Total\s+2 500 FC/);
    assert.deepEqual(await etat(), [559, 16000]);
  });

  test('4. vente mixte de 2 paquets et 3 bouteilles : −27 bouteilles, 10 500 FC', async () => {
    assert.match(await vendre(vendeur, 2, 3), /Total\s+10 500 FC/);
    assert.deepEqual(await etat(), [532, 26500]);
  });

  test('5. crédit de 20 000 FC avec 5 000 FC versés : dette de 15 000 FC, caisse +5 000 FC', async () => {
    await vendeur.getByLabel('Type de vente').selectOption('credit');
    await cliquer(vendeur, 'Choisir un client');
    await cliquer(vendeur.locator('dialog[open]').last(), 'Nouveau client');
    const fiche = await dialogue(vendeur, 'Nouveau client');
    await fiche.getByLabel('Nom du client').fill('Client Scénario');
    await cliquer(fiche, 'Enregistrer');
    await vendeur.locator('main').getByText('Client Scénario').waitFor();
    await vendeur.getByLabel('Payé maintenant').fill('5000');
    await cliquer(await preparerVente(vendeur, 4, 4), 'Enregistrer la vente à crédit');
    assert.match(await lireRecu(vendeur), /Payé\s+5 000 FC\s+Reste à payer\s+15 000 FC/);
    assert.deepEqual(await etat(), [480, 31500]);
  });

  test('6. remboursement partiel de 5 000 FC : dette de 10 000 FC', async () => {
    await aller(responsable, 'Clients et crédits');
    await responsable.getByRole('link', { name: 'Client Scénario' }).click();
    await titre(responsable, 'Client Scénario');
    await rembourser(responsable, '5000');
    assert.match(await lireRecu(responsable), /Dette avant\s+15 000 FC\s+Montant reçu\s+5 000 FC\s+Reste à payer\s+10 000 FC/);
    assert.equal(await caisse(base.admin), 5000);
  });

  test('9. remboursement supérieur à la dette : refus, aucune écriture', async () => {
    const avant = await nombre('payments');
    const d = await rembourser(responsable, '10001');
    await d.getByText('dépasse la dette restante').waitFor();
    await cliquer(d, 'Annuler');
    const [{ id }] = await base.sql('select id from public.credits');
    await assert.rejects(base.admin.rpc('enregistrer_remboursement', { p_cle: uuid(), p_credit_id: id, p_currency: 'CDF', p_amount: 10001 }), { detail: 'remboursement_excessif' });
    assert.deepEqual([await nombre('payments'), await caisse(base.admin)], [avant, 5000]);
  });

  test('7. remboursement total : dette nulle, crédit soldé', async () => {
    await rembourser(responsable, '10000');
    assert.match(await lireRecu(responsable), /Reste à payer\s+0 FC/);
    assert.match(await carte(responsable, 'Reste à payer'), /Aucune dette/);
    assert.equal(await caisse(base.admin), 15000);
  });

  test('8. vente supérieure au stock : refus, aucune écriture', async () => {
    const avant = await nombre('sales');
    await vendeur.getByLabel('Type de vente').selectOption('cash');
    const d = await preparerVente(vendeur, 41);
    await cliquer(d, 'Encaisser et enregistrer');
    await d.locator('.message.erreur').filter({ hasText: 'Stock insuffisant' }).waitFor();
    await cliquer(d, 'Annuler');
    assert.deepEqual([await nombre('sales'), ...await etat()], [avant, 480, 31500]);
  });

  test('10. accès non autorisé : page interdite, puis appels directs à l’API avec le vrai jeton', async () => {
    const page = await entrer(base.vendeur);
    for (const chemin of ['utilisateurs', 'audit', 'depenses', 'approvisionnements', 'rapports', 'parametres']) {
      await page.evaluate((c) => { location.hash = `#/${c}`; }, chemin);
      await page.getByText('ne vous est pas accessible').waitFor();
      await aller(page, 'Tableau de bord');
    }
    const reponses = await page.evaluate(async ({ url, produit, moi }) => {
      const jeton = Object.keys(localStorage).map((k) => { try { return JSON.parse(localStorage[k]).access_token; } catch { return null; } }).find(Boolean);
      const appel = async (chemin, methode = 'GET', corps) => {
        const r = await fetch(`${url}/rest/v1/${chemin}`, { method: methode, headers: { authorization: `Bearer ${jeton}`, 'content-type': 'application/json' }, body: corps && JSON.stringify(corps) });
        const t = await r.text();
        return { statut: r.status, corps: t ? JSON.parse(t) : null };
      };
      return {
        ecritures: await Promise.all([
          appel('stock_balances', 'PATCH', { bottles: 9999 }), appel('sales', 'DELETE'), appel('profiles', 'PATCH', { role: 'super_admin' }),
          appel('price_history', 'POST', { product_id: produit, unit: 'pack', currency: 'CDF', amount: 1 }),
          appel('rpc/modifier_compte', 'POST', { p_user_id: moi, p_full_name: 'Pirate', p_role: 'admin', p_active: true }),
          appel('rpc/definir_prix', 'POST', { p_product_id: produit, p_unit: 'pack', p_currency: 'CDF', p_amount: 1 }),
          appel('rpc/anomalies', 'POST', {}),
        ]).then((l) => l.map((r) => r.statut)),
        lectures: await Promise.all(['audit_logs', 'expenses', 'purchases', 'suppliers'].map((t) => appel(t))).then((l) => l.map((r) => r.corps.length)),
        ventes: (await appel('sales?select=sold_by')).corps.every((v) => v.sold_by === moi),
      };
    }, { url: 'https://abcdefghij.supabase.co', produit: base.produit, moi: base.vendeur.id });
    assert.ok(reponses.ecritures.every((s) => s >= 400 && s < 500), reponses.ecritures.join());
    assert.deepEqual(reponses.lectures, [0, 0, 0, 0]);
    assert.ok(reponses.ventes);
    assert.deepEqual(await etat(), [480, 31500]);
    assert.equal((await base.sql('select role from public.profiles where id = $1', [base.vendeur.id]))[0].role, 'seller');
  });

  test('11. deux vendeurs valident au même instant la vente du dernier paquet : une seule passe', async () => {
    await base.admin.rpc('ajuster_stock', { p_cle: uuid(), p_product_id: base.produit, p_type: 'loss', p_delta: -468, p_reason: 'Mise en place du scénario' });
    const ventes = await nombre('sales');
    await vendeur.reload();
    await titre(vendeur, 'Ventes');
    await aller(autreVendeur, 'Ventes');
    const fenetres = [await preparerVente(vendeur, 1), await preparerVente(autreVendeur, 1)];
    await Promise.all(fenetres.map((d) => cliquer(d, 'Encaisser et enregistrer')));
    const issues = await Promise.all([vendeur, autreVendeur].map((page, i) => Promise.any([
      page.locator('.recu').waitFor().then(() => 'reçu'),
      fenetres[i].locator('.message.erreur').filter({ hasText: 'Stock insuffisant' }).waitFor().then(() => 'refus')])));
    assert.deepEqual(issues.toSorted(), ['refus', 'reçu']);
    assert.deepEqual([await base.stock(), await nombre('sales')], [0, ventes + 1]);
    assert.equal(await caisse(base.vendeur) + await caisse(base.vendeur2), 36000);
  });

  test('12. réseau coupé juste après l’envoi d’une vente : un seul enregistrement au retour', async () => {
    await base.admin.rpc('enregistrer_approvisionnement', { p_cle: uuid(), p_items: [{ product_id: base.produit, packs: 10 }] });
    const ventes = await nombre('sales');
    const avant = await caisse(base.vendeur);
    await vendeur.reload();
    await titre(vendeur, 'Ventes');
    const d = await preparerVente(vendeur, 2);
    essai.supabase.etat.perdreReponse = 'puis coupure';
    await cliquer(d, 'Encaisser et enregistrer');
    assert.match(await lireRecu(vendeur), /REÇU PROVISOIRE[^]*EN ATTENTE/); // l'appareil ne sait pas encore
    assert.equal(await nombre('sales'), ventes + 1); // le serveur, lui, l'avait déjà comptée
    essai.supabase.etat.horsLigne = false;
    const zone = vendeur.locator('section.carte').filter({ hasText: 'Ventes hors connexion de cet appareil' });
    const envoyer = zone.getByRole('button', { name: 'Envoyer maintenant' });
    if (await envoyer.isVisible()) await envoyer.click().catch(() => {});
    await zone.getByText('Enregistrée', { exact: true }).waitFor({ timeout: 20000 });
    assert.deepEqual([await nombre('sales'), await base.stock(), await caisse(base.vendeur)], [ventes + 1, 96, avant + 9000]);
  });

  test('13. clôture avec un écart de −500 FC : calculé par le serveur, expliqué, conservé', async () => {
    const theorique = await caisse(base.vendeur);
    await aller(vendeur, 'Caisse');
    await cliquer(vendeur, 'Compter pour clôturer');
    let d = await dialogue(vendeur, 'Compter ma caisse FC');
    await d.getByLabel('Montant compté').fill(String(theorique - 500));
    await cliquer(d, 'Envoyer le comptage');
    await d.getByText('Écart de -500 FC').waitFor();
    await cliquer(d, 'Envoyer le comptage');
    await succes(vendeur, 'Comptage envoyé');
    await aller(responsable, 'Caisse');
    await cliquer(responsable, 'Valider');
    d = await dialogue(responsable, /Valider la clôture/);
    await cliquer(d, 'Valider la clôture');
    assert.equal(await nombre('cash_closings'), 0); // sans explication, pas de clôture
    await d.getByLabel('Explication').fill('Monnaie mal rendue');
    await cliquer(d, 'Valider la clôture');
    await succes(responsable, 'Clôture validée');
    const [c] = await base.sql('select theoretical_amount::float, counted_amount::float, gap::float, notes from public.cash_closings');
    assert.deepEqual(c, { theoretical_amount: theorique, counted_amount: theorique - 500, gap: -500, notes: 'Monnaie mal rendue' });
    assert.equal(await caisse(base.vendeur), 0);
  });

  test('14. FC et USD : mélanges refusés, totaux toujours séparés', async () => {
    const [fc, usd] = [await base.principale('CDF'), await base.principale('USD')];
    await base.admin.rpc('mouvement_externe', { p_cle: uuid(), p_currency: 'USD', p_amount: 40, p_reason: 'Apport' });
    const soldes = async () => [Number(await base.solde(fc)), Number(await base.solde(usd))];
    const avant = await soldes();
    const categorie = uuid();
    await base.admin.rpc('enregistrer_categorie_depense', { p_id: categorie, p_name: 'Transport' });
    const [{ id: credit }] = await base.sql('select id from public.credits');
    const article = [{ product_id: base.produit, packs: 1 }];
    for (const [fonction, args] of [
      ['enregistrer_depense', { p_account_id: fc, p_category_id: categorie, p_label: 'Taxi', p_currency: 'USD', p_amount: 5 }],
      ['enregistrer_remboursement', { p_credit_id: credit, p_currency: 'USD', p_amount: 1 }],
      ['enregistrer_vente', { p_kind: 'cash', p_currency: 'USD', p_items: article, p_expected_total: 4500 }],
      ['enregistrer_change', { p_from_account: fc, p_to_account: fc, p_from_currency: 'CDF', p_from_amount: 2800, p_rate: 2800 }],
    ]) await assert.rejects(base.admin.rpc(fonction, { p_cle: uuid(), ...args }), (e) => Boolean(e.detail), fonction);
    assert.deepEqual(await soldes(), avant);
    await responsable.reload();
    await titre(responsable, 'Caisse');
    assert.match(await carte(responsable, 'Caisse principale FC'), /FC/);
    const enUsd = await carte(responsable, 'Caisse principale USD');
    assert.match(enUsd, /40,00 USD/);
    assert.doesNotMatch(enUsd, / FC/);
  });

  test('bilan : le rapport du jour reprend exactement les scénarios, sans incohérence ni erreur', async () => {
    // Ventes : 13 500 + 2 500 + 10 500 + 20 000 + 4 500 + 9 000. Tout a été payé.
    await aller(responsable, 'Rapports');
    await responsable.getByText('60\u00a0000\u00a0FC').first().waitFor();
    assert.deepEqual(await base.anomalies(), []);
    for (const { erreurs } of pages) assert.deepEqual(erreurs, []);
  });
});
