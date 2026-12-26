// Produits, fournisseurs, approvisionnements, stock et comptes, depuis l'écran.
import test, { after, before, describe } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID as uuid } from 'node:crypto';
import { normaliser, preparer } from '../outils/navigateur.mjs';

let essai, base, ouvrir, connecter, titre, carte, admin;
const fenetre = (page) => page.locator('dialog[open]');
const cliquer = (zone, nom) => zone.getByRole('button', { name: nom, exact: true }).click();
const succes = (page, texte) => page.locator('main .message.succes').filter({ hasText: texte }).waitFor();
const tarif = (page, unite, devise) => page.locator('tr').filter({ has: page.getByRole('button', { name: 'Modifier', exact: true }) })
  .filter({ hasText: unite }).filter({ hasText: devise });

before(async () => {
  essai = await preparer();
  ({ base, ouvrir, connecter, titre, carte } = essai);
  ({ admin } = base);
});
after(() => essai?.fermer());

async function entrer(chemin, nomPage, utilisateur = admin, options = {}) {
  const o = await ouvrir({ chemin: `#/${chemin}`, ...options });
  await connecter(o.page, utilisateur);
  await titre(o.page, nomPage);
  return o;
}

async function recevoir(page, paquets, plus = async () => {}) {
  await page.getByLabel('Nombre de paquets reçus').fill(String(paquets));
  await plus();
  await cliquer(page, 'Vérifier la réception');
}

describe('gestion du stock', { concurrency: false }, () => {
  test('fournisseur puis réception de 50 paquets, vérifiée avant l’envoi', async () => {
    const { page, erreurs, fermer } = await entrer('fournisseurs', 'Fournisseurs');
    await cliquer(page, 'Nouveau fournisseur');
    await fenetre(page).getByLabel('Nom').fill('Dépôt central');
    await cliquer(fenetre(page), 'Enregistrer');
    await succes(page, 'Fournisseur enregistré');
    assert.match(await carte(page, 'Liste'), /Dépôt central/);

    await page.getByRole('link', { name: 'Approvisionnements' }).click();
    await titre(page, 'Approvisionnements');
    await recevoir(page, 50, () => page.getByLabel('Fournisseur').selectOption({ label: 'Dépôt central' }));
    assert.match(normaliser(await fenetre(page).innerText()), /50 paquets = 600 bouteilles[^]*Dépôt central/);
    assert.equal(await base.stock(), 0); // rien n'est envoyé avant la confirmation
    await cliquer(fenetre(page), 'Enregistrer la réception');
    await succes(page, 'Réception enregistrée');
    assert.equal(await base.stock(), 600);
    assert.match(await carte(page, 'Historique'), /A-\d{4}-000001[^]*50 paquets[^]*Dépôt central/);
    assert.deepEqual(erreurs, []);
    await fermer();
  });

  test('réponse perdue puis nouvel essai : une seule réception', async () => {
    const { page, fermer } = await entrer('approvisionnements', 'Approvisionnements');
    await recevoir(page, 10);
    essai.supabase.etat.perdreReponse = true;
    await cliquer(fenetre(page), 'Enregistrer la réception');
    await fenetre(page).getByText('ne sera pas comptée deux fois').waitFor();
    assert.equal(await base.stock(), 720); // le serveur l'avait bien enregistrée
    await cliquer(fenetre(page), 'Enregistrer la réception');
    await succes(page, 'Réception enregistrée');
    assert.equal(await base.stock(), 720);
    await fermer();
  });

  test('réception payée depuis la caisse principale, refus clair, puis annulation', async () => {
    const principale = await base.principale('CDF');
    const { page, fermer } = await entrer('approvisionnements', 'Approvisionnements');
    const payer = async () => {
      await page.getByLabel('Coût d’achat total').fill('30 000');
      await page.getByLabel('Payé depuis').selectOption(principale);
    };
    await recevoir(page, 5, payer);
    await cliquer(fenetre(page), 'Enregistrer la réception');
    await fenetre(page).getByText('Le solde de la caisse est insuffisant.').waitFor();
    await admin.rpc('mouvement_externe', { p_cle: uuid(), p_currency: 'CDF', p_amount: 50000, p_reason: 'Fonds de départ' });
    await cliquer(fenetre(page), 'Enregistrer la réception');
    await succes(page, 'Réception enregistrée');
    assert.equal(await base.solde(principale), '20000.00');

    await page.getByRole('button', { name: 'Annuler', exact: true }).first().click();
    await fenetre(page).getByLabel('Motif').fill('Livraison refusée');
    await cliquer(fenetre(page), 'Annuler l’approvisionnement');
    await succes(page, 'annulé');
    assert.equal(await base.solde(principale), '50000.00');
    assert.equal(await base.stock(), 720);
    assert.match(await carte(page, 'Historique'), /Livraison refusée/);
    await fermer();
  });

  test('saisies invalides expliquées, sans envoi', async () => {
    const { page, fermer } = await entrer('approvisionnements', 'Approvisionnements');
    for (const [paquets, cout, attendu] of [['0', '', 'Indiquez le nombre'], ['1,5', '', 'Quantité invalide'], ['2', '12,5', 'nombre entier de francs']]) {
      await page.getByLabel('Coût d’achat total').fill(cout);
      await recevoir(page, paquets);
      await page.getByText(attendu).waitFor();
      assert.equal(await fenetre(page).count(), 0);
    }
    await fermer();
  });

  test('casse et inventaire, avec récapitulatif de l’écart', async () => {
    const { page, fermer } = await entrer('stock', 'Stock');
    assert.match(await carte(page, 'American Water'), /60 paquets[^]*720 bouteilles/);
    const corriger = async (type, paquets, bouteilles, motif) => {
      await page.getByLabel('Raison').selectOption(type);
      await page.getByLabel(/^Paquets/).fill(paquets);
      await page.getByLabel(/^Bouteilles/).fill(bouteilles);
      await page.getByLabel('Motif').fill(motif);
      await cliquer(page, 'Vérifier la correction');
    };
    await corriger('inventory', '', '', 'Oubli');
    await page.getByText('Indiquez la quantité, en paquets').waitFor();
    await corriger('breakage', '', '5', 'Chute');
    assert.match(await fenetre(page).innerText(), /− 5 bouteilles[^]*59 paquets et 7 bouteilles/);
    await cliquer(fenetre(page), 'Enregistrer');
    await succes(page, 'Correction');
    assert.equal(await base.stock(), 715);

    await corriger('inventory', '59', '0', 'Inventaire');
    await admin.rpc('enregistrer_approvisionnement', { p_cle: uuid(), p_items: [{ product_id: base.produit, packs: 1 }] });
    await cliquer(fenetre(page), 'Enregistrer');
    await fenetre(page).getByText('Le stock a changé pendant le comptage').waitFor();
    assert.equal(await base.stock(), 727);
    await cliquer(fenetre(page), 'Annuler');
    await cliquer(page, 'Lancer le contrôle');
    await page.getByText('Tout concorde.').waitFor();
    await fermer();
  });

  test('longue liste de mouvements : aucune ligne perdue ni répétée', async () => {
    for (let i = 0; i < 65; i += 1) {
      await admin.rpc('ajuster_stock', { p_cle: uuid(), p_product_id: base.produit, p_type: 'inventory', p_delta: 1, p_reason: `essai ${i}` });
    }
    const { page, fermer } = await entrer('stock', 'Stock');
    const lignes = page.locator('tbody tr');
    assert.equal(await lignes.count(), 30);
    while (await page.getByRole('button', { name: 'Afficher plus' }).count()) {
      const n = await lignes.count();
      await cliquer(page, 'Afficher plus');
      await page.waitForFunction((avant) => document.querySelectorAll('tbody tr').length > avant, n);
    }
    const [{ n }] = await base.sql('select count(*) n from public.stock_movements');
    assert.equal(await lignes.count(), n);
    assert.equal(new Set((await lignes.allInnerTexts()).filter((t) => t.includes('essai'))).size, 65);
    await fermer();
  });

  test('prix : USD non défini signalé, puis fixé ; prix FC modifié et historisé', async () => {
    const { page, fermer } = await entrer('produits', 'Produits et prix');
    assert.match(await tarif(page, 'Paquet', 'USD').innerText(), /Non défini/);
    const fixer = async (unite, devise, prix) => {
      await tarif(page, unite, devise).getByRole('button').click();
      await fenetre(page).getByLabel('Nouveau prix').fill(prix);
      await cliquer(fenetre(page), 'Appliquer ce prix');
      await tarif(page, unite, devise).filter({ hasText: prix }).waitFor();
    };
    await fixer('Paquet', 'USD', '1,75');
    assert.match(normaliser(await tarif(page, 'Paquet', 'USD').innerText()), /1,75 USD/);
    await fixer('Bouteille', 'FC', '600');
    const historique = await carte(page, 'Historique des prix');
    assert.match(historique, /600 FC/);
    assert.match(historique, /500 FC/);
    await fermer();
  });

  test('un vendeur voit le stock, mais ni les mouvements ni les corrections', async () => {
    const { page, fermer } = await entrer('stock', 'Stock', base.vendeur);
    assert.match(await carte(page, 'American Water'), /paquets/);
    assert.equal(await page.getByRole('heading', { name: 'Corriger le stock' }).count(), 0);
    assert.equal(await page.locator('table').count(), 0);
    await fermer();
  });

  test('compte créé, mot de passe provisoire à changer, puis réinitialisé', async () => {
    const { page, fermer } = await entrer('utilisateurs', 'Utilisateurs');
    await cliquer(page, 'Nouvel utilisateur');
    assert.deepEqual(await fenetre(page).getByLabel('Rôle').locator('option').allInnerTexts(), ['Vendeur']);
    await fenetre(page).getByLabel('Nom complet').fill('Nouvelle personne');
    await fenetre(page).getByLabel('Adresse e-mail').fill('nouvelle@test.invalid');
    await cliquer(fenetre(page), 'Créer le compte');
    const secret = page.locator('.secret');
    const provisoire = await secret.innerText();
    await page.keyboard.press('Escape');
    assert.ok(await secret.isVisible());
    await cliquer(page, 'C’est noté');
    await succes(page, 'Compte créé');
    assert.ok(!(await page.content()).includes(provisoire));

    const autre = await ouvrir();
    await connecter(autre.page, 'nouvelle@test.invalid', provisoire);
    await titre(autre.page, 'Choisissez votre mot de passe');
    await autre.page.reload(); // recharger ne permet pas de contourner l'étape
    await titre(autre.page, 'Choisissez votre mot de passe');
    const choisir = async (mot) => {
      await autre.page.getByLabel('Nouveau mot de passe', { exact: true }).fill(mot);
      await autre.page.getByLabel('Confirmer').fill(mot);
      await cliquer(autre.page, 'Enregistrer mon mot de passe');
    };
    await choisir(provisoire);
    await autre.page.getByText('Choisissez d’abord').or(autre.page.getByText("Choisissez d'abord")).waitFor();
    await choisir('monpropre123');
    await titre(autre.page, 'Tableau de bord');

    // Réinitialisé pendant qu'il travaille : ramené à l'étape du mot de passe.
    await page.reload();
    const ligne = page.locator('tr').filter({ hasText: 'Nouvelle personne' });
    await cliquer(ligne, 'Mot de passe');
    await cliquer(fenetre(page), 'Créer un mot de passe provisoire');
    const second = await secret.innerText();
    assert.notEqual(second, provisoire);
    await cliquer(page, 'C’est noté');
    await ligne.getByText('Mot de passe provisoire').waitFor();
    await autre.page.getByRole('link', { name: 'Stock' }).click();
    await titre(autre.page, 'Choisissez votre mot de passe');

    await cliquer(ligne, 'Désactiver');
    await cliquer(fenetre(page), 'Désactiver');
    await succes(page, 'Compte désactivé');
    assert.equal(await page.locator('tr').filter({ hasText: 'Super' }).getByRole('button').count(), 0);
    await autre.fermer();
    await fermer();
  });

  test('téléphone : aucune page ne déborde, fenêtres comprises', async () => {
    const { page, fermer } = await entrer('stock', 'Stock', admin, { taille: { width: 320, height: 568 } });
    for (const [chemin, nom] of [['stock', 'Stock'], ['approvisionnements', 'Approvisionnements'], ['fournisseurs', 'Fournisseurs'], ['produits', 'Produits et prix'], ['utilisateurs', 'Utilisateurs']]) {
      await page.goto(`${essai.adresse}#/${chemin}`);
      await titre(page, nom);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, chemin);
      if (process.env.AWM_CAPTURES) await page.screenshot({ path: `${process.env.AWM_CAPTURES}/${chemin}-320.png` });
    }
    await cliquer(page, 'Nouvel utilisateur');
    assert.ok(await fenetre(page).evaluate((d) => d.scrollWidth <= d.clientWidth));
    await fermer();
  });
});
