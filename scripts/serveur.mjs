// Serveur local reproduisant GitHub Pages : site dans un sous-dossier, 404 réelles.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const RACINE = fileURLToPath(new URL('../app/', import.meta.url));
export const BASE = '/Gescom-rdc/';
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png',
};

export function creerServeur() {
  return createServer(async (requete, reponse) => {
    try {
      const chemin = decodeURIComponent(new URL(requete.url, 'http://local').pathname);
      if (!chemin.startsWith(BASE)) throw new Error('hors du site');
      const fichier = normalize(join(RACINE, chemin.slice(BASE.length) || 'index.html'));
      if (!fichier.startsWith(RACINE)) throw new Error('hors du site');
      const contenu = await readFile(fichier);
      reponse.writeHead(200, { 'content-type': TYPES[extname(fichier)] ?? 'application/octet-stream' });
      reponse.end(contenu);
    } catch {
      reponse.writeHead(404).end('404');
    }
  });
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  creerServeur().listen(8080, '127.0.0.1', () => console.log(`http://127.0.0.1:8080${BASE}`));
}
