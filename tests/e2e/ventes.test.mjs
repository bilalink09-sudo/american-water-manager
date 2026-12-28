// Ventes, clients, crédits, remboursements et reçus, depuis l'écran.
import test, { after, before, describe } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID as uuid } from 'node:crypto';
import { normaliser, preparer } from '../outils/navigateur.mjs';

let essai, base, admin, vendeur, titre, carte;
const fenetre = (page) => page.locator('dialog[open]').last();
const cliquer = (zone, nom) => zone.getByRole('button', { name: nom, exact: true }).click();
const succes = (page, texte) => page.locator('main .message.succes').filter({ hasText: texte }).waitFor();
const texte = async (zone) => normaliser(await zone.innerText());
const dialogue = async (page, nom) => { const d = page.getByRole('dialog', { name: nom }); await d.waitFor(); return d; };
const capture = (page, nom) => process.env.AWM_CAPTURES && page.screenshot({ path: `${process.env.AWM_CAPTURES}/v-${nom}.png`, fullPage: true });

before(async () => {
  essai = await preparer();
  ({ base, titre, carte } = essai);
  ({ admin, vendeur } = base);
  await admin.rpc('enregistrer_approvisionnement', { p_cle: uuid(), p_items: [{ product_id: base.produit, packs: 50 }] });
});
after(() => essai?.fermer());

async function entrer(utilisateur, chemin, nomPage, options = {}) {
  const o = await essai.ouvrir({ chemin: `#/${chemin}`, ...options });
  await essai.connecter(o.page, utilisateur);
  await titre(o.page, nomPage);
  return o;
}
const soldeDe = async (u) => Number((await base.sql("select balance from public.cash_accounts where user_id = $1 and currency = 'CDF'", [u.id]))[0].balance);
async function saisir(page, paquets, bouteilles) {
  await page.getByLabel('Paquets', { exact: true }).fill(String(paquets || ''));
  await page.getByLabel('Bouteilles', { exact: true }).fill(String(bouteilles || ''));
}
async function recu(page) {
  const d = await dialogue(page, 'Reçu');
  await d.locator('.recu').waitFor();
  return { zone: d, contenu: await texte(d.locator('.recu')) };
}

describe('ventes et crédits', { concurrency: false }, () => {
  test('vendeur : ouverture de caisse, vente mixte au comptant, reçu', async () => {
    const { page, erreurs, fermer } = await entrer(vendeur, 'ventes', 'Ventes');
    await saisir(page, 2, 3);
    assert.equal(await texte(page.locator('.total')), 'Total : 10 500 FC');
    await cliquer(page, 'Vérifier la vente');
    const ouverture = await dialogue(page, 'Ouvrir votre caisse FC ?');
    assert.match(await texte(ouverture), /contenir 0 FC/);
    await cliquer(ouverture, 'Ouvrir ma caisse');
    const confirmation = await dialogue(page, 'Confirmer la vente');
    assert.match(await texte(confirmation), /2 paquets × 4 500 FC\s+9 000 FC\s+3 bouteilles × 500 FC\s+1 500 FC\s+Total\s+10 500 FC/);
    assert.equal(await base.stock(), 600);
    await cliquer(confirmation, 'Encaisser et enregistrer');
    const r = await recu(page);
    assert.match(r.contenu, /American Water\s+Reçu de vente\s+V-\d{4}-000001[^]*Paiement\s+R-\d{4}-000001[^]*2 paquets × 4 500 FC\s+9 000 FC[^]*Total\s+10 500 FC\s+Payé\s+10 500 FC/);
    assert.doesNotMatch(r.contenu, /Tél|null|undefined|ANNULÉ/);
    await cliquer(r.zone, 'Fermer');
    await succes(page, /V-\d{4}-000001 enregistrée/);
    assert.equal(await base.stock(), 573);
    assert.match(await carte(page, 'Mes ventes'), /2 paquets, 3 bouteilles[^]*10 500 FC[^]*Payée/);
    assert.equal(await page.getByRole('button', { name: 'Annuler' }).count(), 0);
    assert.deepEqual(erreurs, []);
    await fermer();
  });

  test('boutons + et −, conseil du paquet à partir de 12 bouteilles, prix USD absent', async () => {
    const { page, fermer } = await entrer(vendeur, 'ventes', 'Ventes');
    for (let i = 0; i < 2; i += 1) await cliquer(page, 'Plus : Bouteilles');
    await cliquer(page, 'Moins : Bouteilles');
    assert.equal(await page.getByLabel('Bouteilles', { exact: true }).inputValue(), '1');
    await saisir(page, 1, 14);
    assert.match(await texte(page.locator('.message.info').filter({ hasText: 'à l’unité' })), /12 bouteilles à l’unité coûtent 6 000 FC ; un paquet coûte 4 500 FC/);
    assert.equal(await texte(page.locator('.total')), 'Total : 11 500 FC'); // conseillé, jamais imposé
    await cliquer(page, 'Compter en paquets');
    assert.equal(await texte(page.locator('.total')), 'Total : 10 000 FC');
    assert.deepEqual(await page.getByLabel('Devise').locator('option').allTextContents(), ['FC']);
    await saisir(page, '', '');
    await cliquer(page, 'Vérifier la vente');
    await page.getByText('Indiquez le nombre de paquets').waitFor();
    await fermer();
  });

  test('réponse perdue puis nouvel essai : une seule vente', async () => {
    const { page, fermer } = await entrer(vendeur, 'ventes', 'Ventes');
    await saisir(page, 1, 0);
    await cliquer(page, 'Vérifier la vente');
    const d = await dialogue(page, 'Confirmer la vente');
    essai.supabase.etat.perdreReponse = true;
    await cliquer(d, 'Encaisser et enregistrer');
    await d.getByText('ne sera pas comptée deux fois').waitFor();
    await cliquer(d, 'Encaisser et enregistrer');
    await recu(page);
    assert.equal(await base.stock(), 561);
    const [{ n }] = await base.sql('select count(*)::int n from public.sales');
    assert.equal(n, 2);
    await fermer();
  });

  test('stock insuffisant : averti, puis refusé par le serveur sans rien changer', async () => {
    const { page, fermer } = await entrer(vendeur, 'ventes', 'Ventes');
    await saisir(page, 60, 0);
    await page.getByText('le stock affiché est insuffisant').waitFor();
    await cliquer(page, 'Vérifier la vente');
    const d = await dialogue(page, 'Confirmer la vente');
    await cliquer(d, 'Encaisser et enregistrer');
    await d.locator('.message.erreur').filter({ hasText: /stock/i }).waitFor();
    assert.equal(await base.stock(), 561);
    await fermer();
  });

  test('prix modifié pendant la vente : le serveur refuse, l’écran se met à jour', async () => {
    const { page, fermer } = await entrer(vendeur, 'ventes', 'Ventes');
    await saisir(page, 0, 1);
    await cliquer(page, 'Vérifier la vente');
    const d = await dialogue(page, 'Confirmer la vente');
    const prix = (montant) => admin.rpc('definir_prix', { p_product_id: base.produit, p_unit: 'bottle', p_currency: 'CDF', p_amount: montant });
    await prix(600);
    await cliquer(d, 'Encaisser et enregistrer');
    await d.getByText('Le total a changé').waitFor();
    await page.locator('.total').filter({ hasText: '600' }).waitFor({ state: 'attached' });
    await prix(500);
    assert.equal(await base.stock(), 561);
    await fermer();
  });

  test('crédit de 20 000 FC avec 5 000 FC payés, nouveau client, puis remboursements', async () => {
    const { page, erreurs, fermer } = await entrer(vendeur, 'ventes', 'Ventes');
    const caisse = await soldeDe(vendeur);
    await page.getByLabel('Type de vente').selectOption('credit');
    await saisir(page, 4, 4);
    await cliquer(page, 'Vérifier la vente');
    await page.getByText('Une vente à crédit exige un client').waitFor();
    await cliquer(page, 'Choisir un client');
    await fenetre(page).getByLabel('Nom ou téléphone').fill('Mama');
    await fenetre(page).getByText('Aucun client trouvé').waitFor();
    await cliquer(fenetre(page), 'Nouveau client');
    const fiche = await dialogue(page, 'Nouveau client');
    assert.equal(await fiche.getByLabel('Nom du client').inputValue(), 'Mama');
    await fiche.getByLabel('Nom du client').fill('Mama Essai');
    await cliquer(fiche, 'Enregistrer');
    await page.locator('main').getByText('Mama Essai').waitFor();
    await page.getByLabel('Payé maintenant').fill('25000');
    await cliquer(page, 'Vérifier la vente');
    await page.getByText('dépasse le total').waitFor();
    await page.getByLabel('Payé maintenant').fill('5 000');
    await page.getByLabel('À payer avant le').fill('2030-01-31');
    await cliquer(page, 'Vérifier la vente');
    const d = await dialogue(page, 'Confirmer la vente');
    assert.match(await texte(d), /Total\s+20 000 FC\s+Client\s+Mama Essai\s+Payé maintenant\s+5 000 FC\s+Reste à payer\s+15 000 FC/);
    await cliquer(d, 'Enregistrer la vente à crédit');
    const r = await recu(page);
    assert.match(r.contenu, /Vente à crédit[^]*Client\s+Mama Essai[^]*Payé\s+5 000 FC\s+Reste à payer\s+15 000 FC\s+À payer avant le\s+31\/01\/2030/);
    await cliquer(r.zone, 'Fermer');
    assert.equal(await soldeDe(vendeur) - caisse, 5000); // le crédit impayé n'entre pas en caisse

    // Le vendeur voit la dette mais n'encaisse pas : la permission est désactivée par défaut.
    await page.getByRole('link', { name: 'Clients et crédits' }).click();
    await page.getByRole('link', { name: 'Mama Essai' }).click();
    await titre(page, 'Mama Essai');
    assert.match(await carte(page, 'Reste à payer'), /15 000 FC/);
    assert.equal(await page.getByRole('button', { name: 'Encaisser' }).count(), 0);
    assert.equal(await page.getByRole('button', { name: 'Modifier la fiche' }).count(), 0);
    assert.deepEqual(erreurs, []);
    await fermer();
  });

  test('responsable : remboursement partiel, excès refusé, puis total', async () => {
    const { page, erreurs, fermer } = await entrer(admin, 'clients', 'Clients et crédits');
    await page.getByLabel('Afficher').selectOption('dettes');
    await page.getByRole('link', { name: 'Mama Essai' }).click();
    await titre(page, 'Mama Essai');
    await cliquer(page, 'Encaisser');
    await cliquer(await dialogue(page, 'Ouvrir votre caisse FC ?'), 'Ouvrir ma caisse');
    let d = await dialogue(page, 'Encaisser un remboursement');
    await d.getByLabel('Montant reçu').fill('15 001');
    await cliquer(d, 'Enregistrer le remboursement');
    await d.getByText('dépasse la dette restante').waitFor();
    await d.getByLabel('Montant reçu').fill('5 000');
    essai.supabase.etat.perdreReponse = true;
    await cliquer(d, 'Enregistrer le remboursement');
    await d.getByText('ne sera pas comptée deux fois').waitFor();
    await cliquer(d, 'Annuler'); // fermer puis rouvrir ne doit pas compter deux fois non plus
    await cliquer(page, 'Encaisser');
    d = await dialogue(page, 'Encaisser un remboursement');
    await d.getByLabel('Montant reçu').fill('5000');
    await cliquer(d, 'Enregistrer le remboursement');
    let r = await recu(page);
    assert.match(r.contenu, /Reçu de remboursement\s+R-\d{4}-\d{6}[^]*Client\s+Mama Essai[^]*Dette avant\s+15 000 FC\s+Montant reçu\s+5 000 FC\s+Reste à payer\s+10 000 FC/);
    await cliquer(r.zone, 'Fermer');
    assert.match(await carte(page, 'Reste à payer'), /10 000 FC/);
    await cliquer(page, 'Encaisser');
    d = await dialogue(page, 'Encaisser un remboursement');
    await d.getByRole('button', { name: /Tout payer/ }).click();
    await cliquer(d, 'Enregistrer le remboursement');
    r = await recu(page);
    assert.match(r.contenu, /Montant reçu\s+10 000 FC\s+Reste à payer\s+0 FC/);
    await cliquer(r.zone, 'Fermer');
    assert.match(await carte(page, 'Reste à payer'), /Aucune dette/);
    assert.equal(await soldeDe(admin), 15000);
    assert.deepEqual(erreurs, []);
    await fermer();
  });

  test('responsable : annulation d’un remboursement puis de la vente, reçu marqué', async () => {
    const { page, fermer } = await entrer(admin, 'clients', 'Clients et crédits');
    await page.getByRole('link', { name: 'Mama Essai' }).click();
    await titre(page, 'Mama Essai');
    await page.locator('section.carte').filter({ has: page.getByRole('heading', { name: 'Remboursements' }) }).getByRole('button', { name: 'Annuler' }).first().click();
    let d = await dialogue(page, /Annuler le remboursement/);
    await d.getByLabel('Motif').fill('Billet refusé');
    await d.getByLabel('Caisse qui rend').selectOption({ index: 1 });
    await cliquer(d, 'Annuler le remboursement');
    await succes(page, 'annulé');
    assert.match(await carte(page, 'Reste à payer'), /10 000 FC/);

    await page.getByRole('link', { name: 'Ventes', exact: true }).click();
    await titre(page, 'Ventes');
    const ligne = page.locator('tbody tr').filter({ hasText: 'Mama Essai' });
    await ligne.getByRole('button', { name: 'Annuler' }).click();
    d = await dialogue(page, /Annuler la vente/);
    assert.match(await texte(d), /À rendre au client : 10 000 FC/); // 5 000 à la vente + 5 000 remboursés
    await d.getByLabel('Motif').fill('Retour complet');
    await d.getByLabel('Caisse qui rend').selectOption({ index: 1 });
    await cliquer(d, 'Annuler la vente');
    await succes(page, 'annulée');
    assert.match(await texte(ligne), /Annulée Retour complet/);
    await cliquer(ligne, 'Reçu');
    assert.match((await recu(page)).contenu, /ANNULÉ/);
    assert.equal(await base.stock(), 561);
    await fermer();
  });

  test('coordonnées du dépôt : super admin seulement, reprises sur le reçu', async () => {
    const refuse = await essai.ouvrir({ chemin: '#/parametres' });
    await essai.connecter(refuse.page, admin);
    await refuse.page.getByText('ne vous est pas accessible').waitFor();
    await refuse.fermer();
    const { page, erreurs, fermer } = await entrer(base.superAdmin, 'parametres', 'Paramètres');
    await page.getByText('coordonnées du dépôt sont incomplètes').waitFor();
    await page.getByLabel('Adresse').fill('Avenue de l’Essai 1');
    await page.getByLabel('Téléphone').fill('000 000 000');
    await page.getByLabel('Message en bas').fill('<b>Merci</b>');
    await cliquer(page, 'Enregistrer');
    await succes(page, 'Coordonnées enregistrées');
    await page.getByRole('link', { name: 'Ventes', exact: true }).click();
    await titre(page, 'Ventes');
    await page.getByRole('button', { name: 'Reçu' }).last().click();
    assert.match((await recu(page)).contenu, /Avenue de l’Essai 1\s+Tél\. 000 000 000[^]*<b>Merci<\/b>$/);
    assert.deepEqual(erreurs, []);
    await fermer();
  });

  test('impression : le reçu seul, à la taille du papier, choix retenu', async () => {
    const { page, fermer } = await entrer(vendeur, 'ventes', 'Ventes');
    await page.evaluate(() => { window.print = () => {}; });
    await page.getByRole('button', { name: 'Reçu' }).last().click();
    for (const [format, largeur] of [['58', 58], ['80', 80], ['a4', 210]]) {
      const { zone } = await recu(page);
      await zone.getByLabel('Papier').selectOption(format);
      await cliquer(zone, 'Imprimer');
      const pdf = await page.pdf({ preferCSSPageSize: true, printBackground: true, path: process.env.AWM_CAPTURES && `${process.env.AWM_CAPTURES}/recu-${format}.pdf` });
      const contenu = pdf.toString('latin1');
      const [, l] = /\/MediaBox\s*\[\s*0 0 ([\d.]+)/.exec(contenu);
      assert.ok(Math.abs(l * 25.4 / 72 - largeur) < 1, `${format} : ${l * 25.4 / 72} mm`);
      assert.equal(contenu.match(/\/Type\s*\/Page\b/g).length, 1, format); // ni page vide, ni menu
      await page.evaluate(() => dispatchEvent(new Event('afterprint')));
      assert.equal(await page.locator('.impression').count(), 0);
    }
    await page.reload();
    await page.getByRole('button', { name: 'Reçu' }).last().click();
    assert.equal(await (await recu(page)).zone.getByLabel('Papier').inputValue(), 'a4');
    await fermer();
  });

  test('caisse de la veille non clôturée : la vente est bloquée avec une explication', async () => {
    const autre = await base.creer('seller');
    await autre.rpc('ouvrir_caisse', { p_currency: 'CDF' });
    await base.sql('alter table public.cash_sessions disable trigger user');
    await base.sql("update public.cash_sessions set business_date = business_date - 1, opened_at = opened_at - interval '1 day' where user_id = $1", [autre.id]);
    await base.sql('alter table public.cash_sessions enable trigger user');
    const { page, fermer } = await entrer(autre, 'ventes', 'Ventes');
    await page.getByText('n’est pas clôturée').waitFor();
    await saisir(page, 1, 0);
    await cliquer(page, 'Vérifier la vente');
    await page.locator('form .message.erreur').filter({ hasText: 'clôturée' }).waitFor();
    assert.equal(await base.stock(), 561);
    await fermer();
  });

  test('téléphone de 320 à 390 px : rien ne déborde', async () => {
    for (const width of [320, 390]) {
      const { page, fermer } = await entrer(admin, 'ventes', 'Ventes', { taille: { width, height: 740 } });
      const deborde = () => page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
      await saisir(page, 1, 12);
      assert.equal(await deborde(), false, `ventes ${width}`);
      await capture(page, `ventes-${width}`);
      await page.getByRole('button', { name: 'Reçu' }).first().click();
      await recu(page);
      assert.equal(await deborde(), false, `reçu ${width}`);
      if (process.env.AWM_CAPTURES) await page.screenshot({ path: `${process.env.AWM_CAPTURES}/v-recu-${width}.png` });
      await cliquer(fenetre(page), 'Fermer');
      await page.getByRole('button', { name: 'Menu' }).click();
      await page.getByRole('link', { name: 'Clients et crédits' }).click();
      await page.getByRole('link', { name: 'Mama Essai' }).click();
      await titre(page, 'Mama Essai');
      assert.equal(await deborde(), false, `fiche ${width}`);
      await capture(page, `fiche-${width}`);
      await fermer();
    }
    assert.deepEqual(await base.anomalies(), []);
  });
});
