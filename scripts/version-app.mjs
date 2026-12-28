// Écrit dans app/sw.js la liste des fichiers de l'application et leur empreinte.
// À lancer après toute modification de app/ ; un test échoue si c'est oublié.
import { createHash } from 'node:crypto';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';

const APP = new URL('../app/', import.meta.url);
const EXCLUS = /^(sw\.js|config(\.example)?\.json|vendor\/.*LICENSE\.txt)$/;

export async function genererSw() {
  const fichiers = (await readdir(fileURLToPath(APP), { recursive: true, withFileTypes: true })).filter((f) => f.isFile())
    .map((f) => `${f.parentPath}/${f.name}`.slice(fileURLToPath(APP).length).replace(/^\//, '')).filter((f) => !EXCLUS.test(f)).sort();
  const actuel = await readFile(new URL('sw.js', APP), 'utf8');
  const code = actuel.replace(/\/\* debut-genere \*\/[^]*\/\* fin-genere \*\//, '');
  const empreinte = createHash('sha256').update(code);
  for (const f of fichiers) empreinte.update(f).update(await readFile(new URL(f, APP)));
  const bloc = `/* debut-genere */\nconst VERSION = '${empreinte.digest('hex').slice(0, 16)}';\nconst FICHIERS = [\n${fichiers.map((f) => `  '${f}',\n`).join('')}];\n/* fin-genere */`;
  return { actuel, attendu: actuel.replace(/\/\* debut-genere \*\/[^]*\/\* fin-genere \*\//, bloc), fichiers };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const { attendu, fichiers } = await genererSw();
  await writeFile(new URL('sw.js', APP), attendu);
  console.log(`app/sw.js : ${fichiers.length} fichiers.`);
}
