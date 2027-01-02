// Fichiers de l'application disponibles sans réseau. Les données n'y passent jamais.
// VERSION et FICHIERS sont écrits par « npm run version-app » ; un test vérifie qu'ils sont à jour.
/* debut-genere */
const VERSION = 'ee52e626f60d87ed';
const FICHIERS = [
  'css/base.css',
  'icones/icone-180.png',
  'icones/icone-192.png',
  'icones/icone-512.png',
  'icones/icone.svg',
  'index.html',
  'js/core/config.js',
  'js/core/formats.js',
  'js/core/journal.js',
  'js/core/montants.js',
  'js/core/navigation.js',
  'js/core/periodes.js',
  'js/core/session.js',
  'js/core/supabase.js',
  'js/main.js',
  'js/modules/approvisionnements.js',
  'js/modules/audit.js',
  'js/modules/caisse.js',
  'js/modules/choix-client.js',
  'js/modules/choix-periode.js',
  'js/modules/clients.js',
  'js/modules/commerciaux.js',
  'js/modules/commun-caisse.js',
  'js/modules/connexion.js',
  'js/modules/depenses.js',
  'js/modules/fournisseurs.js',
  'js/modules/mon-compte.js',
  'js/modules/parametres.js',
  'js/modules/produits.js',
  'js/modules/rapports.js',
  'js/modules/recu.js',
  'js/modules/stock.js',
  'js/modules/tableau-de-bord.js',
  'js/modules/utilisateurs.js',
  'js/modules/ventes-en-attente.js',
  'js/modules/ventes.js',
  'js/offline/file.js',
  'js/offline/horloge.js',
  'js/offline/installation.js',
  'js/offline/reseau.js',
  'js/offline/stockage.js',
  'js/ui/cadre.js',
  'js/ui/composants.js',
  'js/ui/dom.js',
  'js/ui/icones.js',
  'manifest.webmanifest',
  'polices/figtree.woff2',
  'vendor/supabase-js-2.121.0.js',
];
/* fin-genere */
const PREFIXE = `awm ${self.registration.scope} `; // d'autres sites peuvent partager la même adresse
const CACHE = PREFIXE + VERSION;
const CONFIG = new URL('config.json', self.registration.scope).href;

const recopier = async (cache, adresse) => {
  const reponse = await fetch(adresse, { cache: 'no-cache' });
  if (reponse.ok) await cache.put(adresse, reponse.clone());
  return reponse;
};

self.addEventListener('install', (evenement) => evenement.waitUntil((async () => {
  const cache = await caches.open(CACHE);
  // Tout ou rien : jamais un mélange de deux versions.
  await cache.addAll(FICHIERS.map((f) => new Request(f, { cache: 'no-cache' })));
  await recopier(cache, CONFIG);
})()));

self.addEventListener('activate', (evenement) => evenement.waitUntil((async () => {
  for (const nom of await caches.keys()) if (nom.startsWith(PREFIXE) && nom !== CACHE) await caches.delete(nom);
  await self.clients.claim();
})()));

self.addEventListener('message', (evenement) => { if (evenement.data === 'appliquer') self.skipWaiting(); });

/** La configuration suit le déploiement : réseau d'abord, copie en cas de coupure. */
async function lireConfig() {
  const cache = await caches.open(CACHE);
  let minuterie;
  try {
    return await Promise.race([recopier(cache, CONFIG), new Promise((_, echec) => { minuterie = setTimeout(echec, 4000); })]);
  } catch {
    return (await cache.match(CONFIG)) ?? Response.error();
  } finally { clearTimeout(minuterie); }
}

self.addEventListener('fetch', (evenement) => {
  const { request } = evenement;
  if (request.method !== 'GET' || !request.url.startsWith(self.registration.scope)) return; // Supabase : jamais intercepté
  const adresse = request.url.split(/[?#]/)[0];
  if (adresse === CONFIG) { evenement.respondWith(lireConfig()); return; }
  const fichier = adresse === self.registration.scope ? `${adresse}index.html` : adresse;
  evenement.respondWith(caches.open(CACHE).then((c) => c.match(fichier)).then((r) => r ?? fetch(request)));
});
