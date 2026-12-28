// Sauvegarde chiffrée puis restauration réelle dans un projet neuf.
import test, { after, before, describe } from 'node:test';
import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { creerBase, refus, uuid } from '../outils/base.mjs';

let b, dossier, temporaire, cles, neuf, fichier, vente;
const cleVente = uuid();
const lancer = (script, argument, env) => new Promise((ok) => {
  execFile('node', [new URL(`../../scripts/${script}.mjs`, import.meta.url).pathname, argument], { env: { ...process.env, TMPDIR: temporaire, ...env } },
    (erreur, sortie, plainte) => ok({ code: erreur?.code ?? 0, texte: sortie + plainte }));
});
const nouvelleCle = (nom) => {
  const chemin = join(dossier, nom);
  execFileSync('age-keygen', ['-o', chemin], { stdio: 'pipe' });
  return { chemin, publique: /age1[a-z0-9]+/.exec(readFileSync(chemin, 'utf8'))[0] };
};
const restaurer = (projet, quoi = fichier, cle = cles.chemin) => lancer('restaurer', quoi, { AWM_BASE_URL: projet.adresse, AWM_CLE_PRIVEE: cle });
const vendre = (qui, packs, cle = uuid()) => qui.rpc('enregistrer_vente', { p_cle: cle, p_kind: 'cash', p_currency: 'CDF', p_items: [{ product_id: b.produit, packs }], p_expected_total: 4500 * packs });

before(async () => {
  dossier = mkdtempSync(join(tmpdir(), 'awm-essai-'));
  temporaire = join(dossier, 'temporaire');
  mkdirSync(temporaire);
  cles = nouvelleCle('cle');
  b = await creerBase();
  await b.sql(`insert into auth.identities select id, 'email' from auth.users;
    create schema supabase_migrations authorization awm_proprietaire;
    set role awm_proprietaire;
    create table supabase_migrations.schema_migrations (version text primary key, name text);
    insert into supabase_migrations.schema_migrations values ('1', 'socle');
    reset role`);
  // Un peu de tout : vente, crédit, remboursement, annulation, dépense, change, écart, refus.
  const { admin, vendeur, vendeur2 } = b;
  const [fc, usd] = [await b.principale('CDF'), await b.principale('USD')];
  await admin.rpc('enregistrer_approvisionnement', { p_cle: uuid(), p_items: [{ product_id: b.produit, packs: 50000 }] });
  for (const u of [admin, vendeur, vendeur2]) await u.rpc('ouvrir_caisse', { p_currency: 'CDF' });
  vente = await vendre(vendeur, 3, cleVente);
  const erreur = await vendre(vendeur, 1);
  const [caisse] = await b.sql("select id from public.cash_accounts where user_id = $1 and currency = 'CDF'", [vendeur.id]);
  await admin.rpc('annuler_vente', { p_cle: uuid(), p_sale_id: erreur.id, p_reason: 'Erreur de saisie', p_account_id: caisse.id });
  const client = uuid();
  await vendeur.rpc('enregistrer_client', { p_id: client, p_name: 'Client confidentiel' });
  const credit = await admin.rpc('enregistrer_vente', { p_cle: uuid(), p_kind: 'credit', p_currency: 'CDF', p_customer_id: client,
    p_items: [{ product_id: b.produit, packs: 4, bottles: 4 }], p_expected_total: 20000, p_paid: 5000 });
  const [{ id }] = await b.sql('select id from public.credits where sale_id = $1', [credit.id]);
  await admin.rpc('enregistrer_remboursement', { p_cle: uuid(), p_credit_id: id, p_currency: 'CDF', p_amount: 5000 });
  await vendre(vendeur2, 2);
  const [s] = await b.sql('select id from public.cash_sessions where user_id = $1', [vendeur2.id]);
  await vendeur2.rpc('compter_caisse', { p_session_id: s.id, p_counted: 8500 });
  await admin.rpc('valider_cloture', { p_cle: uuid(), p_session_id: s.id, p_expected_theoretical: 9000, p_float_left: 0, p_notes: 'Écart' });
  await admin.rpc('enregistrer_change', { p_cle: uuid(), p_from_account: fc, p_to_account: usd, p_from_currency: 'CDF', p_from_amount: 2800, p_rate: 2800 });
  await vendeur.rpc('synchroniser_vente', { p_cle: uuid(), p_currency: 'CDF', p_items: [{ product_id: b.produit, packs: 1 }], p_expected_total: 1, p_customer_id: null, p_sold_at: new Date() });
  neuf = await b.projetNeuf();
});
after(async () => { await neuf?.fermer(); await b?.fermer(); if (dossier) rmSync(dossier, { recursive: true, force: true }); });

describe('sauvegarde et restauration', { concurrency: false }, () => {
  test('sauvegarde faite pendant des ventes, illisible sans la clé privée', async () => {
    let actif = true;
    const ventes = (async () => { let n = 0; while (actif) { await vendre(b.vendeur, 1); n += 1; } return n; })();
    const r = await lancer('sauvegarder', dossier, { AWM_BASE_URL: b.adresse('awm_proprietaire'), AWM_CLE_SAUVEGARDE: cles.publique });
    actif = false;
    assert.ok(await ventes > 3);
    assert.equal(r.code, 0, r.texte);
    fichier = join(dossier, readdirSync(dossier).find((f) => f.endsWith('.age')));
    const contenu = readFileSync(fichier);
    for (const clair of ['Client confidentiel', 'test.invalid', 'PGDMP', 'manifeste']) assert.ok(!contenu.includes(clair), clair);
    assert.match(contenu.subarray(0, 30).toString(), /^age-encryption.org/);
  });

  test('restauration conforme : données, règles et droits identiques', async () => {
    const r = await restaurer(neuf);
    assert.equal(r.code, 0, r.texte);
    assert.match(r.texte, /Restauration conforme : \d+ contrôles identiques/);
    assert.deepEqual(await neuf.sql('select * from private.anomalies()'), []);
    // Le projet neuf ouvrait tout par défaut : rien ne doit être resté ouvert.
    assert.deepEqual(await neuf.sql(`select tablename from pg_tables where schemaname = 'public'
      and (not rowsecurity or has_table_privilege('anon', 'public.' || tablename, 'select') or has_table_privilege('authenticated', 'public.' || tablename, 'insert,update,delete,truncate'))`), []);
    assert.deepEqual(await neuf.sql(`select proname from pg_proc where pronamespace in ('public'::regnamespace, 'private'::regnamespace)
      and (has_function_privilege('anon', oid, 'execute') or has_function_privilege('service_role', oid, 'execute'))`), []);
  });

  test('le travail reprend où il s’était arrêté', async () => {
    const vendeur = neuf.utilisateur(b.vendeur.id);
    assert.equal((await vendre(vendeur, 3, cleVente)).reference, vente.reference); // vente déjà connue : pas de doublon
    const [{ avant }] = await neuf.sql('select max(reference) as avant from public.sales');
    const suivante = await vendre(vendeur, 1);
    assert.equal(+suivante.reference.slice(-6), +avant.slice(-6) + 1);
    await assert.rejects(vendeur.rpc('annuler_vente', { p_cle: uuid(), p_sale_id: suivante.id, p_reason: 'essai' }), refus('acces_refuse'));
    await assert.rejects(neuf.sql('delete from public.sales'));
    await assert.rejects(neuf.sql('update public.audit_logs set action = $1', ['x']));
    assert.deepEqual(await vendeur.lire('select * from public.audit_logs'), []);
    assert.deepEqual(await neuf.sql('select * from private.anomalies()'), []);
  });

  test('refus : projet non vide, mauvaise clé, fichier abîmé, clé privée donnée par erreur', async () => {
    const ventes = () => neuf.sql('select count(*)::int as n from public.sales');
    const avant = await ventes();
    const occupe = await restaurer(neuf);
    assert.equal(occupe.code, 1);
    assert.match(occupe.texte, /pas vide/);
    assert.deepEqual(await ventes(), avant);

    const vide = await b.projetNeuf();
    try {
      assert.equal((await restaurer(vide, fichier, nouvelleCle('autre').chemin)).code, 1);
      const abime = readFileSync(fichier);
      abime[abime.length - 100] ^= 1;
      writeFileSync(join(dossier, 'abime'), abime);
      assert.equal((await restaurer(vide, join(dossier, 'abime'))).code, 1);
      assert.deepEqual(await vide.sql("select tablename from pg_tables where schemaname in ('public', 'private')"), []);
    } finally { await vide.fermer(); }

    const secrete = /AGE-SECRET-KEY-\S+/.exec(readFileSync(cles.chemin, 'utf8'))[0];
    const r = await lancer('sauvegarder', dossier, { AWM_BASE_URL: b.adresse('awm_proprietaire'), AWM_CLE_SAUVEGARDE: secrete });
    assert.equal(r.code, 1);
    assert.ok(!r.texte.includes(secrete));
    assert.deepEqual(readdirSync(temporaire), []);
  });
});
