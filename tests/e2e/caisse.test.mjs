// Clôtures, caisse principale, dépenses et change, depuis l'écran.
import test, { after, before, describe } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID as uuid } from 'node:crypto';
import { normaliser, preparer } from '../outils/navigateur.mjs';

let essai, base, admin, vendeur, superAdmin, titre, carte;
const cliquer = (zone, nom) => zone.getByRole('button', { name: nom, exact: true }).click();
const succes = (page, texte) => page.locator('main .message.succes').filter({ hasText: texte }).waitFor();
const texte = async (zone) => normaliser(await zone.innerText());
const dialogue = async (page, nom) => { const d = page.getByRole('dialog', { name: nom }); await d.waitFor(); return d; };
const vendre = (qui, paquets = 1) => qui.rpc('enregistrer_vente', { p_cle: uuid(), p_kind: 'cash', p_currency: 'CDF', p_items: [{ product_id: base.produit, packs: paquets }], p_expected_total: 4500 * paquets });
const principale = async (devise = 'CDF') => Number(await base.solde(await base.principale(devise)));

before(async () => {
  essai = await preparer();
  ({ base, titre, carte } = essai);
  ({ admin, vendeur, superAdmin } = base);
  await admin.rpc('enregistrer_approvisionnement', { p_cle: uuid(), p_items: [{ product_id: base.produit, packs: 50 }] });
});
after(() => essai?.fermer());

async function entrer(utilisateur, chemin, nomPage, options = {}) {
  const o = await essai.ouvrir({ chemin: `#/${chemin}`, ...options });
  await essai.connecter(o.page, utilisateur);
  await titre(o.page, nomPage);
  return o;
}
async function filtrer(page, libelle, valeur, attendu) {
  const c = page.getByLabel(libelle);
  await (await c.evaluate((e) => e.tagName) === 'SELECT' ? c.selectOption(valeur) : c.fill(valeur));
  await c.dispatchEvent('change');
  await page.locator('main').getByText(attendu).first().waitFor();
}

describe('caisse et dépenses', { concurrency: false }, () => {
  test('apport puis transfert vers la caisse d’un vendeur', async () => {
    await vendeur.rpc('ouvrir_caisse', { p_currency: 'CDF' });
    const { page, erreurs, fermer } = await entrer(admin, 'caisse', 'Caisse');
    const zone = page.locator('section.carte').filter({ has: page.getByRole('heading', { name: 'Caisse principale FC' }) });
    await cliquer(zone, 'Apport ou retrait');
    let d = await dialogue(page, /Apport ou retrait/);
    await d.getByLabel('Montant').fill('50 000');
    await d.getByLabel('Motif').fill('Fonds de départ');
    essai.supabase.etat.perdreReponse = true;
    await cliquer(d, 'Enregistrer');
    await d.getByText('ne sera pas comptée deux fois').waitFor();
    await cliquer(d, 'Annuler'); // fermer puis recommencer à l'identique : un seul apport
    await cliquer(zone, 'Apport ou retrait');
    d = await dialogue(page, /Apport ou retrait/);
    await d.getByLabel('Montant').fill('50000');
    await d.getByLabel('Motif').fill('Fonds de départ');
    await cliquer(d, 'Enregistrer');
    await succes(page, 'Opération enregistrée');
    assert.equal(await principale(), 50000);
    await cliquer(zone, 'Transférer');
    d = await dialogue(page, /Transférer/);
    await d.getByLabel('Montant').fill('5000');
    await d.getByLabel('Motif').fill('Monnaie');
    await cliquer(d, 'Transférer');
    await succes(page, 'Transfert enregistré');
    assert.equal(await principale(), 45000);
    assert.deepEqual(erreurs, []);
    await fermer();
  });

  test('vendeur : solde théorique détaillé, écart annoncé avant l’envoi, caisse figée', async () => {
    await vendre(vendeur, 2);
    const { page, erreurs, fermer } = await entrer(vendeur, 'caisse', 'Caisse');
    assert.match(await carte(page, 'Ma caisse FC'), /Solde à l’ouverture\s+0 FC\s+Transfert \(1\)\s+\+5 000 FC\s+Vente \(1\)\s+\+9 000 FC\s+Solde théorique : 14 000 FC/);
    assert.equal(await page.getByRole('heading', { name: /Caisse principale|Caisses à clôturer/ }).count(), 0);
    assert.deepEqual(await page.locator('.onglets a').allInnerTexts(), ['Caisses', 'Mouvements', 'Clôtures']);
    await cliquer(page, 'Compter pour clôturer');
    const d = await dialogue(page, 'Compter ma caisse FC');
    await d.getByLabel('Montant compté').fill('13 500');
    await cliquer(d, 'Envoyer le comptage');
    await d.getByText('Écart de -500 FC').waitFor();
    assert.equal((await base.sql('select status from public.cash_sessions'))[0].status, 'open');
    await cliquer(d, 'Envoyer le comptage');
    await succes(page, 'Comptage envoyé');
    assert.match(await carte(page, 'Ma caisse FC'), /Compté : 13 500 FC. En attente/);
    await assert.rejects(vendre(vendeur));
    await page.goto(`${essai.adresse}#/caisse/change`);
    await page.getByText('ne vous est pas accessible').waitFor();
    assert.deepEqual(erreurs, []);
    await fermer();
  });

  test('responsable : renvoi, recomptage, validation avec explication et fonds laissé', async () => {
    const { page, erreurs, fermer } = await entrer(admin, 'caisse', 'Caisse');
    await cliquer(page, 'Renvoyer');
    let d = await dialogue(page, /Renvoyer/);
    await d.getByLabel('Motif').fill('À recompter');
    await cliquer(d, 'Renvoyer le comptage');
    await succes(page, 'Comptage renvoyé');
    await vendeur.rpc('compter_caisse', { p_session_id: (await base.sql('select id from public.cash_sessions'))[0].id, p_counted: 13500 });
    await page.reload();
    await titre(page, 'Caisse');
    assert.match(await carte(page, 'Caisses à clôturer'), /14 000 FC\s+13 500 FC\s+-500 FC/);
    await cliquer(page, 'Valider');
    d = await dialogue(page, /Valider la clôture/);
    assert.match(await texte(d), /Solde théorique\s+14 000 FC\s+Montant compté\s+13 500 FC\s+Écart\s+-500 FC/);
    await d.getByLabel('Fonds laissé').fill('20000');
    await d.getByLabel('Explication').fill('Monnaie mal rendue');
    await cliquer(d, 'Valider la clôture');
    await d.getByText('dépasse le montant compté').waitFor();
    await d.getByLabel('Fonds laissé').fill('3 500');
    await cliquer(d, 'Valider la clôture');
    await succes(page, '10 000 FC versés');
    assert.equal(await principale(), 55000);
    await page.getByRole('link', { name: 'Clôtures' }).click();
    await titre(page, 'Clôtures de caisse');
    assert.match(await carte(page, 'Clôtures'), /14 000 FC\s+13 500 FC\s+-500 FC\s+10 000 FC/);
    assert.equal(await page.getByRole('button', { name: 'Rouvrir' }).count(), 0);
    await cliquer(page, 'Détail');
    d = await dialogue(page, 'Détail de la caisse');
    await d.getByText('Observation :').waitFor();
    assert.match(await texte(d), /Versement à la clôture \(1\)\s+-10 000 FC[^]*Monnaie mal rendue/);
    assert.deepEqual(erreurs, []);
    await fermer();
  });

  test('super administrateur : réouverture motivée, puis nouvelle clôture', async () => {
    const { page, fermer } = await entrer(superAdmin, 'caisse/clotures', 'Clôtures de caisse');
    await cliquer(page, 'Rouvrir');
    const d = await dialogue(page, 'Rouvrir cette caisse ?');
    await d.getByLabel('Motif').fill('Vente oubliée');
    await cliquer(d, 'Rouvrir la caisse');
    await succes(page, 'Caisse rouverte');
    assert.match(await carte(page, 'Clôtures'), /Rouverte Vente oubliée/);
    assert.equal(await principale(), 45000);
    await page.getByRole('link', { name: 'Caisses', exact: true }).click();
    await titre(page, 'Caisse');
    await cliquer(page, 'Compter'); // un responsable peut compter à la place du vendeur
    const c = await dialogue(page, /Compter la caisse de/);
    await c.getByLabel('Montant compté').fill('14000');
    await cliquer(c, 'Envoyer le comptage');
    await succes(page, 'Comptage envoyé');
    await cliquer(page, 'Valider');
    await cliquer(await dialogue(page, /Valider la clôture/), 'Valider la clôture');
    await succes(page, '14 000 FC versés');
    assert.equal(await principale(), 59000);
    await fermer();
  });

  test('caisse de la veille : le vendeur la compte, un responsable valide, les ventes reprennent', async () => {
    const autre = await base.creer('seller');
    const { session_id: id } = await autre.rpc('ouvrir_caisse', { p_currency: 'CDF' });
    await base.sql("update public.cash_sessions set business_date = business_date - 1, opened_at = opened_at - interval '1 day' where id = $1", [id]);
    const { page, fermer } = await entrer(autre, 'caisse', 'Caisse');
    await page.getByText('vos ventes sont bloquées').waitFor();
    await cliquer(page, 'Compter pour clôturer');
    const d = await dialogue(page, /Compter ma caisse/);
    await d.getByLabel('Montant compté').fill('0');
    await cliquer(d, 'Envoyer le comptage');
    await succes(page, 'Comptage envoyé');
    await admin.rpc('valider_cloture', { p_cle: uuid(), p_session_id: id, p_expected_theoretical: 0 });
    await page.reload();
    await titre(page, 'Caisse');
    await page.getByRole('button', { name: 'Ouvrir ma caisse' }).first().click();
    await cliquer(await dialogue(page, /Ouvrir votre caisse/), 'Ouvrir ma caisse');
    await succes(page, 'est ouverte');
    await vendre(autre);
    await fermer();
  });

  test('contrôle de la caisse principale : écart expliqué, solde inchangé', async () => {
    const { page, fermer } = await entrer(admin, 'caisse', 'Caisse');
    await cliquer(page.locator('section.carte').filter({ has: page.getByRole('heading', { name: 'Caisse principale FC' }) }), 'Contrôler');
    const d = await dialogue(page, /Contrôler/);
    await d.getByLabel('Montant compté').fill('58 000');
    await cliquer(d, 'Enregistrer le contrôle');
    await d.getByText('Écart de -1 000 FC').waitFor();
    await d.getByLabel('Observation').fill('Billet manquant');
    await cliquer(d, 'Enregistrer le contrôle');
    await succes(page, 'écart de -1 000 FC');
    assert.equal(await principale(), 59000);
    await page.getByRole('link', { name: 'Contrôles' }).click();
    await titre(page, 'Contrôles');
    assert.match(await carte(page, 'Contrôles de la caisse principale'), /59 000 FC\s+58 000 FC\s+-1 000 FC\s+Billet manquant/);
    await fermer();
  });

  test('change : aperçu, enregistrement, devises jamais mélangées', async () => {
    const { page, erreurs, fermer } = await entrer(admin, 'caisse/change', 'Change');
    await page.getByLabel('Montant donné').fill('28 000');
    await page.getByLabel('Taux').fill('2 800');
    await cliquer(page, 'Vérifier le change');
    const d = await dialogue(page, 'Confirmer le change');
    assert.match(await texte(d), /28 000 FC\s+Taux\s+1 USD = 2800 FC\s+Entre en caisse principale\s+10,00 USD/);
    await cliquer(d, 'Enregistrer le change');
    await succes(page, '10,00 USD reçus');
    assert.deepEqual([await principale(), await principale('USD')], [31000, 10]);
    assert.match(await carte(page, 'Historique'), /C-\d{4}-000001[^]*28 000 FC\s+2800\s+10,00 USD/);
    assert.deepEqual(erreurs, []);
    await fermer();
  });

  test('dépenses : catégorie, enregistrement, filtres, solde insuffisant, annulation', async () => {
    const { page, erreurs, fermer } = await entrer(admin, 'depenses', 'Dépenses');
    await page.getByText('Créez d’abord une catégorie').waitFor();
    await cliquer(page, 'Nouvelle catégorie');
    let d = await dialogue(page, 'Nouvelle catégorie');
    await d.getByLabel('Nom').fill('Transport');
    await cliquer(d, 'Enregistrer');
    await succes(page, 'Catégorie enregistrée');
    await cliquer(page, 'Nouvelle catégorie');
    d = await dialogue(page, 'Nouvelle catégorie');
    await d.getByLabel('Nom').fill('transport');
    await cliquer(d, 'Enregistrer');
    await d.getByText('existe déjà').waitFor();
    await cliquer(d, 'Annuler');

    const saisir = async (libelle, montant, caisse) => {
      await page.getByLabel('Libellé').fill(libelle);
      await page.getByLabel('Payée depuis').selectOption({ label: normaliser(caisse).replaceAll(/(\d) (?=\d|FC|USD)/g, '$1\u00a0') });
      await page.getByLabel('Montant', { exact: true }).fill(montant);
      await cliquer(page, 'Vérifier la dépense');
      const c = await dialogue(page, 'Confirmer la dépense');
      await cliquer(c, 'Enregistrer la dépense');
      return c;
    };
    d = await saisir('Taxi', '99 000', 'Caisse principale (31 000 FC)');
    await d.getByText('solde de la caisse est insuffisant').waitFor();
    await cliquer(d, 'Annuler');
    await saisir('Taxi', '6 000', 'Caisse principale (31 000 FC)');
    await succes(page, /D-\d{4}-000001 enregistrée/);
    await saisir('Carburant', '2,50', 'Caisse principale (10,00 USD)');
    await succes(page, /D-\d{4}-000002 enregistrée/);
    assert.deepEqual([await principale(), await principale('USD')], [25000, 7.5]);
    assert.match(await carte(page, 'Total par catégorie'), /Total : 6 000 FC\s+Total : 2,50 USD/);

    await page.getByLabel('Devise').selectOption('USD');
    await page.locator('section.carte', { hasText: 'Total par catégorie' }).filter({ hasNotText: 'Total : 6' }).waitFor();
    assert.doesNotMatch(await carte(page, 'Historique'), /Taxi/);
    await filtrer(page, 'Au', '2020-01-01', 'Aucune dépense sur cette période.');
    await page.reload();
    await titre(page, 'Dépenses');
    await page.locator('tr').filter({ hasText: 'Taxi' }).getByRole('button', { name: 'Annuler' }).click();
    d = await dialogue(page, /Annuler la dépense/);
    await d.getByLabel('Motif').fill('Erreur de saisie');
    await cliquer(d, 'Annuler la dépense');
    await succes(page, 'annulée');
    assert.equal(await principale(), 31000);
    assert.doesNotMatch(await carte(page, 'Total par catégorie'), /6 000 FC/);
    assert.deepEqual(erreurs, []);
    await fermer();
  });

  test('mouvements : responsable tout, vendeur les siens, filtres par caisse et par jour', async () => {
    const { page, fermer } = await entrer(admin, 'caisse/mouvements', 'Mouvements de caisse');
    const tout = await carte(page, 'Mouvements');
    for (const m of [/D-\d{4}-000001 · Taxi/, /C-\d{4}-000001/, /Caisse principale · Monnaie/, /Réouverture/, /-28 000 FC/]) assert.match(tout, m);
    await page.getByLabel('Devise').selectOption('USD');
    await page.locator('section.carte').filter({ hasNotText: 'Taxi' }).waitFor();
    assert.doesNotMatch(await carte(page, 'Mouvements'), /\d FC/);
    await filtrer(page, 'Au', '2020-01-01', 'Aucun mouvement.');
    await fermer();
    const v = await entrer(vendeur, 'caisse/mouvements', 'Mouvements de caisse');
    const siens = await carte(v.page, 'Mouvements');
    assert.match(siens, /Vente\s+V-/);
    assert.doesNotMatch(siens, /Taxi|Apport|Change/);
    assert.deepEqual(v.erreurs, []);
    await v.fermer();
    assert.deepEqual(await base.anomalies(), []);
  });

  test('téléphone de 320 et 390 px : aucune page ne déborde', async () => {
    await vendeur.rpc('ouvrir_caisse', { p_currency: 'CDF' });
    for (const width of [320, 390]) {
      const { page, fermer } = await entrer(admin, 'caisse', 'Caisse', { taille: { width, height: 740 } });
      for (const [chemin, nom] of [['caisse', 'Caisse'], ['caisse/mouvements', 'Mouvements de caisse'], ['caisse/clotures', 'Clôtures de caisse'], ['caisse/change', 'Change'], ['caisse/controles', 'Contrôles'], ['depenses', 'Dépenses']]) {
        await page.goto(`${essai.adresse}#/${chemin}`);
        await titre(page, nom);
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, `${chemin} ${width}`);
        if (process.env.AWM_CAPTURES) await page.screenshot({ path: `${process.env.AWM_CAPTURES}/c-${chemin.replace('/', '-')}-${width}.png`, fullPage: true });
      }
      await fermer();
    }
  });
});
