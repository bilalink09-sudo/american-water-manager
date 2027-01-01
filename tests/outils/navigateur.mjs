// Application réelle dans un navigateur, reliée au Supabase de test.
import { createRequire } from 'node:module';
import { BASE, creerServeur } from '../../scripts/serveur.mjs';
import { creerSupabaseLocal, MOT_DE_PASSE, URL_SUPABASE } from './supabase-local.mjs';

// `require` permet d'utiliser aussi un Playwright installé hors du projet.
const { chromium } = createRequire(import.meta.url)('playwright');
export const CONFIG = { environnement: 'test', supabaseUrl: URL_SUPABASE, supabaseClePublique: 'sb_publishable_exemple' };
export const normaliser = (texte) => texte.replaceAll('\u00a0', ' ');

export async function preparer() {
  const site = { coupe: false, fichiers: { 'config.json': JSON.stringify(CONFIG) } };
  const serveur = creerServeur(site);
  await new Promise((ok) => serveur.listen(0, '127.0.0.1', ok));
  const adresse = `http://127.0.0.1:${serveur.address().port}${BASE}`;
  const prets = await Promise.allSettled([creerSupabaseLocal(), chromium.launch()]);
  const [supabase, navigateur] = prets.map((p) => p.value);
  const echec = prets.find((p) => p.status === 'rejected');
  if (echec) { // sans cette fermeture, le programme de test attendrait sans fin
    serveur.close();
    await Promise.all([navigateur?.close(), supabase?.fermer()]);
    throw echec.reason;
  }

  async function ouvrir({ config = CONFIG, taille = { width: 1366, height: 768 }, chemin = '', installee = false } = {}) {
    // « installee » : avec le Service Worker, comme sur un vrai appareil.
    const contexte = await navigateur.newContext({ viewport: taille, serviceWorkers: installee ? 'allow' : 'block' });
    const page = await contexte.newPage();
    page.setDefaultTimeout(8000);
    const erreurs = [];
    page.on('pageerror', (e) => erreurs.push(e.message));
    page.on('console', (m) => /Content Security Policy/.test(m.text()) && erreurs.push(m.text()));
    if (!installee) await page.route('**/config.json', (r) => (config ? r.fulfill({ json: config }) : r.fulfill({ status: 404, body: '' })));
    await page.route(`${URL_SUPABASE}/**`, supabase.repondre);
    await page.goto(adresse + chemin);
    return { page, contexte, erreurs, fermer: () => contexte.close() };
  }

  return {
    supabase, base: supabase.base, adresse, ouvrir, site,
    async connecter(page, utilisateur, motDePasse = MOT_DE_PASSE) {
      await page.getByLabel('Adresse e-mail').fill(typeof utilisateur === 'string' ? utilisateur : await supabase.email(utilisateur));
      await page.getByLabel('Mot de passe').fill(motDePasse);
      await page.getByRole('button', { name: 'Se connecter' }).click();
    },
    titre: (page, texte) => page.getByRole('heading', { level: 1, name: texte }).waitFor(),
    carte: (page, nom) => page.locator('section.carte').filter({ has: page.getByRole('heading', { name: nom, exact: true }) })
      .innerText().then(normaliser),
    menu: (page) => page.locator('nav li').allInnerTexts().then((l) => l.map((t) => t.split('\n')[0])),
    async fermer() {
      await navigateur.close();
      serveur.close();
      await supabase.fermer();
    },
  };
}
