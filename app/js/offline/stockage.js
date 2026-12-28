// Données gardées sur l'appareil (IndexedDB) : dernières lectures et ventes en attente.

const VIE_LECTURES = 3 * 864e5; // au-delà, une donnée ancienne tromperait plus qu'elle n'aiderait
let base = null; // promesse d'ouverture
let nom = 'awm';

const attendre = (requete) => new Promise((ok, echec) => {
  requete.onsuccess = () => ok(requete.result);
  requete.onerror = () => echec(requete.error);
});

/** Une base par projet Supabase : les données de test et de production ne se mélangent pas. */
export function choisirBase(supabaseUrl) { nom = `awm-${new URL(supabaseUrl).hostname.split('.')[0]}`; }

function ouvrir() {
  base ??= new Promise((ok, echec) => {
    const requete = indexedDB.open(nom, 1);
    requete.onupgradeneeded = () => {
      requete.result.createObjectStore('lectures', { keyPath: 'cle' });
      requete.result.createObjectStore('ventes', { keyPath: 'cle' });
    };
    requete.onsuccess = () => {
      requete.result.onclose = () => { base = null; };
      requete.result.onversionchange = () => { requete.result.close(); base = null; };
      ok(requete.result);
    };
    requete.onerror = () => { base = null; echec(requete.error); };
  });
  return base;
}

/** Exécute `action(magasin)` et attend que l'écriture soit réellement sur le disque. */
async function transaction(magasin, mode, action) {
  const t = (await ouvrir()).transaction(magasin, mode, { durability: 'strict' });
  const fin = new Promise((ok, echec) => { t.oncomplete = ok; t.onabort = () => echec(t.error); });
  const resultat = await action(t.objectStore(magasin));
  await fin;
  return resultat;
}

// Lectures : un simple confort. Une panne du stockage ne doit jamais gêner le travail en ligne.
export const lectures = {
  async garder(utilisateur, cle, donnees) {
    try {
      await transaction('lectures', 'readwrite', (m) => attendre(m.put({ cle: `${utilisateur} ${cle}`, donnees, date: Date.now() })));
    } catch { /* stockage plein ou indisponible */ }
  },
  async retrouver(utilisateur, cle) {
    try {
      const lu = await transaction('lectures', 'readonly', (m) => attendre(m.get(`${utilisateur} ${cle}`)));
      return lu && Date.now() - lu.date < VIE_LECTURES ? lu : null;
    } catch { return null; }
  },
  async vider() {
    try { await transaction('lectures', 'readwrite', (m) => attendre(m.clear())); } catch { /* rien à vider */ }
  },
};

// Ventes : ici, une panne est toujours signalée.
export const ventes = {
  toutes: () => transaction('ventes', 'readonly', (m) => attendre(m.getAll())),
  ajouter: (vente) => transaction('ventes', 'readwrite', (m) => attendre(m.add(vente))),
  enregistrer: (vente) => transaction('ventes', 'readwrite', (m) => attendre(m.put(vente))),
  retirer: (cle) => transaction('ventes', 'readwrite', (m) => attendre(m.delete(cle))),
};
