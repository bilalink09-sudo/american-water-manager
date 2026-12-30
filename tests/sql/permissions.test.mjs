// Droits vérifiés par appel direct à la base, sans passer par l'interface.
import test, { after, before, describe } from 'node:test';
import assert from 'node:assert/strict';
import { creerBase, refus, uuid } from '../outils/base.mjs';

let b, admin, vendeur, vendeur2, superAdmin;
const interdit = (e) => { assert.equal(e.code, '42501', e.message); return true; };

before(async () => {
  b = await creerBase();
  ({ admin, vendeur, vendeur2, superAdmin } = b);
  await admin.rpc('enregistrer_approvisionnement', { p_cle: uuid(), p_items: [{ product_id: b.produit, packs: 100 }] });
  for (const v of [vendeur, vendeur2]) {
    await v.rpc('ouvrir_caisse', { p_currency: 'CDF' });
    await v.rpc('enregistrer_vente', { p_cle: uuid(), p_kind: 'cash', p_currency: 'CDF', p_items: [{ product_id: b.produit, packs: 1 }], p_expected_total: 4500 });
  }
});
after(() => b?.fermer());

const tables = () => b.sql("select tablename as t from pg_tables where schemaname = 'public' order by 1").then((r) => r.map((l) => l.t));
const fonctions = () => b.sql(`select p.oid::regprocedure::text as signature, p.proname as nom, p.prosecdef, p.proconfig, n.nspname as schema,
  has_function_privilege('anon', p.oid, 'execute') as anon, has_function_privilege('service_role', p.oid, 'execute') as service,
  has_function_privilege('authenticated', p.oid, 'execute') as connecte
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public', 'private')`);

/** Appels de chaque fonction de l'API avec ses seuls arguments obligatoires, tous nuls. */
const appelsApi = (sauf = []) => b.sql(`select p.proname as nom, format('select public.%I(%s)', p.proname,
    (select string_agg('null::' || format_type(t, null), ', ' order by i) from unnest(p.proargtypes) with ordinality x (t, i)
      where i <= p.pronargs - p.pronargdefaults)) as requete
  from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname <> all ($1)`, [sauf]);

describe('permissions', { concurrency: false }, () => {
  test('RLS active partout, aucun droit d’écriture sur aucune table', async () => {
    assert.deepEqual(await b.sql("select relname from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r' and not relrowsecurity"), []);
    for (const t of await tables()) {
      const [d] = await b.sql(`select has_table_privilege('authenticated', $1, 'insert, update, delete, truncate, references, trigger') as ecrire,
        has_any_column_privilege('authenticated', $1, 'insert, update') as colonnes,
        has_table_privilege('anon', $1, 'select, insert, update, delete, truncate') as anon,
        has_table_privilege('service_role', $1, 'select, insert, update, delete, truncate') as service`, [`public.${t}`]);
      assert.deepEqual(d, { ecrire: false, colonnes: false, anon: false, service: false }, t);
      for (const u of [superAdmin, vendeur]) await assert.rejects(u.lire(`delete from public.${t}`), interdit);
    }
  });

  test('fonctions : search_path figé, rien pour les visiteurs, fonctions internes fermées', async () => {
    const liste = await fonctions();
    assert.ok(liste.length > 30);
    for (const f of liste) {
      assert.deepEqual(f.proconfig, ['search_path=""'], f.signature);
      assert.equal(f.anon, false, f.signature);
      assert.equal(f.service, false, f.signature);
      assert.equal(f.connecte, f.schema === 'public' || f.nom === 'mon_role', f.signature);
    }
  });

  test('visiteur, compte sans profil et compte désactivé n’ont accès à rien', async () => {
    const anonyme = b.utilisateur(null, 'anon');
    const sansProfil = b.utilisateur(await b.connexion());
    const desactive = await b.creer('admin');
    await superAdmin.rpc('modifier_compte', { p_user_id: desactive.id, p_full_name: 'Ancien', p_role: 'admin', p_active: false });
    await assert.rejects(anonyme.lire('select * from public.products'), interdit);
    await assert.rejects(anonyme.rpc('ouvrir_caisse', { p_currency: 'CDF' }), interdit);
    for (const u of [sansProfil, desactive]) {
      for (const t of await tables()) {
        const lignes = await u.lire(`select * from public.${t}`);
        assert.equal(lignes.length, u === desactive && t === 'profiles' ? 1 : 0, t);
      }
    }
    assert.equal(await sansProfil.rpc('ma_session'), null);
    assert.equal((await desactive.rpc('ma_session')).actif, false);
    // Chaque autre fonction de l'API refuse, quels que soient les arguments.
    for (const f of await appelsApi(['ma_session'])) {
      for (const u of [sansProfil, desactive]) await assert.rejects(u.lire(f.requete), interdit, f.nom);
    }
  });

  test('un vendeur ne peut appeler aucune opération de responsable', async () => {
    const permises = ['ouvrir_caisse', 'compter_caisse', 'enregistrer_vente', 'enregistrer_client', 'enregistrer_remboursement',
      'ma_session', 'signaler_connexion', 'tableau_de_bord', 'lister_clients', 'resumer_session', 'synchroniser_vente',
      'remettre_bonus', 'lister_commerciaux'];
    const api = await appelsApi(permises);
    assert.equal(api.length, 34);
    for (const f of api) await assert.rejects(vendeur.lire(f.requete), refus('acces_refuse'), f.nom);
  });

  test('un vendeur ne lit que ses ventes et sa caisse, jamais les coûts ni l’audit', async () => {
    for (const [t, colonne] of [['sales', 'sold_by'], ['payments', 'received_by'], ['cash_accounts', 'user_id'], ['cash_sessions', 'user_id'], ['cash_movements', 'created_by']]) {
      const lignes = await vendeur.lire(`select * from public.${t}`);
      assert.ok(lignes.length > 0 && lignes.every((l) => l[colonne] === vendeur.id), t);
      assert.ok((await admin.lire(`select * from public.${t}`)).length > lignes.length, t);
    }
    assert.equal((await vendeur.lire('select * from public.sale_items')).length, 1);
    assert.equal((await vendeur.lire('select * from public.profiles')).length, 1);
    for (const t of ['purchases', 'purchase_items', 'suppliers', 'expenses', 'stock_movements', 'audit_logs']) {
      assert.deepEqual(await vendeur.lire(`select * from public.${t}`), [], t);
    }
    assert.equal((await vendeur.lire('select * from public.stock_balances')).length, 1);
    assert.deepEqual(await admin.lire('select * from public.audit_logs'), []);
    assert.ok((await superAdmin.lire('select * from public.audit_logs')).length > 0);
  });

  test('le tableau de bord d’un vendeur se limite à ses opérations', async () => {
    const v = await vendeur.rpc('tableau_de_bord');
    const a = await admin.rpc('tableau_de_bord');
    assert.deepEqual(v.ventes, { CDF: { nombre: 1, montant: '4500.00' } });
    assert.deepEqual(a.ventes, { CDF: { nombre: 2, montant: '9000.00' } });
    assert.equal(v.depenses, null);
    assert.deepEqual(a.depenses, {});
    assert.equal(v.caisses.length, 1);
    assert.equal(a.caisses.length, 4);
    assert.deepEqual(v.operations.map((o) => o.type), ['vente']);
    assert.ok(a.operations.some((o) => o.type === 'approvisionnement'));
  });

  test('un vendeur ne compte pas la caisse d’un autre et ne modifie pas une fiche client', async () => {
    const [s] = await b.sql('select id from public.cash_sessions where user_id = $1', [vendeur2.id]);
    await assert.rejects(vendeur.rpc('compter_caisse', { p_session_id: s.id, p_counted: 0 }), refus('acces_refuse'));
    const id = uuid();
    await vendeur.rpc('enregistrer_client', { p_id: id, p_name: 'Mado' });
    await vendeur.rpc('enregistrer_client', { p_id: id, p_name: 'Mado' }); // simple renvoi accepté
    await assert.rejects(vendeur.rpc('enregistrer_client', { p_id: id, p_name: 'Autre' }), refus('acces_refuse'));
    await admin.rpc('enregistrer_client', { p_id: id, p_name: 'Mado K.' });
  });

  test('remboursement par un vendeur : fermé par défaut, activable par le super administrateur seul', async () => {
    const client = uuid();
    await vendeur.rpc('enregistrer_client', { p_id: client, p_name: 'Débiteur' });
    const v = await vendeur.rpc('enregistrer_vente', { p_cle: uuid(), p_kind: 'credit', p_currency: 'CDF', p_customer_id: client,
      p_items: [{ product_id: b.produit, packs: 1 }], p_expected_total: 4500 });
    const [c] = await vendeur.lire('select id from public.credits where sale_id = $1', [v.id]);
    const rembourser = () => vendeur.rpc('enregistrer_remboursement', { p_cle: uuid(), p_credit_id: c.id, p_currency: 'CDF', p_amount: 500 });
    const permettre = (qui, accordee, permission = 'remboursement.encaisser') => qui.rpc('definir_permission', { p_role: 'seller', p_permission: permission, p_granted: accordee });
    await assert.rejects(rembourser(), refus('acces_refuse'));
    await assert.rejects(permettre(admin, true), refus('acces_refuse'));
    await assert.rejects(permettre(superAdmin, true, 'prix.modifier'), refus('permission_inconnue'));
    await permettre(superAdmin, true);
    await rembourser();
    await permettre(superAdmin, false);
    await assert.rejects(rembourser(), refus('acces_refuse'));
  });

  test('élévation de privilèges impossible', async () => {
    const modifier = (qui, cible, role, actif = true) => qui.rpc('modifier_compte', { p_user_id: cible.id, p_full_name: 'Nom', p_role: role, p_active: actif });
    const autreAdmin = await b.creer('admin');
    await assert.rejects(modifier(admin, admin, 'super_admin'), refus('acces_refuse'));
    await assert.rejects(modifier(admin, vendeur, 'admin'), refus('acces_refuse'));
    await assert.rejects(modifier(admin, superAdmin, 'super_admin', false), refus('acces_refuse'));
    await assert.rejects(modifier(admin, autreAdmin, 'admin', false), refus('acces_refuse'));
    await assert.rejects(modifier(superAdmin, superAdmin, 'admin'), refus('compte_personnel'));
    await assert.rejects(modifier(superAdmin, superAdmin, 'super_admin', false), refus('compte_personnel'));
    const nouveau = await b.connexion();
    const creer = (qui, role) => qui.rpc('creer_profil', { p_user_id: nouveau, p_full_name: 'Nouveau', p_role: role });
    await assert.rejects(creer(b.utilisateur(nouveau), 'super_admin'), refus('acces_refuse'));
    await assert.rejects(creer(admin, 'super_admin'), refus('acces_refuse'));
    await assert.rejects(creer(admin, 'admin'), refus('acces_refuse'));
    await assert.rejects(creer(admin, 'chef'), refus('role_invalide'));
    await creer(admin, 'seller');
    await assert.rejects(creer(superAdmin, 'admin'), refus('profil_existant'));
    await modifier(admin, vendeur2, 'seller', false);
    await assert.rejects(b.sql("select private.creer_premier_super_admin('x@y.z', 'Pirate')"), refus('deja_cree'));
  });

  test('mot de passe provisoire : aucun accès avant un vrai changement', async () => {
    const id = await b.connexion();
    await admin.rpc('creer_profil', { p_user_id: id, p_full_name: 'Nouveau', p_role: 'seller' });
    const u = b.utilisateur(id);
    const bloque = async () => {
      assert.equal((await u.rpc('ma_session')).mot_de_passe_provisoire, true);
      assert.deepEqual(await u.lire('select * from public.products'), []);
      await assert.rejects(u.rpc('ouvrir_caisse', { p_currency: 'CDF' }), refus('acces_refuse'));
      await assert.rejects(u.rpc('confirmer_mot_de_passe'), refus('mot_de_passe_inchange'));
    };
    await bloque();
    await b.changerMotDePasse(id);
    await u.rpc('confirmer_mot_de_passe');
    await u.rpc('ouvrir_caisse', { p_currency: 'CDF' });
    await assert.rejects(u.rpc('confirmer_mot_de_passe'), refus('acces_refuse'));

    // Réinitialisation : bloqué dès la première étape, même si la suite échoue.
    await admin.rpc('commencer_reinitialisation', { p_user_id: id });
    await b.changerMotDePasse(id);
    await assert.rejects(u.rpc('confirmer_mot_de_passe'), refus('reinitialisation_inachevee'));
    await admin.rpc('terminer_reinitialisation', { p_user_id: id });
    await bloque();

    const reinitialiser = (qui, cible) => qui.rpc('commencer_reinitialisation', { p_user_id: cible });
    await assert.rejects(reinitialiser(admin, superAdmin.id), refus('acces_refuse'));
    await assert.rejects(reinitialiser(admin, admin.id), refus('acces_refuse'));
    await assert.rejects(reinitialiser(superAdmin, superAdmin.id), refus('compte_personnel'));
    await assert.rejects(reinitialiser(superAdmin, uuid()), refus('compte_introuvable'));
    const [{ n }] = await b.sql("select count(*) n from public.audit_logs where action = 'compte.reinitialisation' and entity_id = $1", [id]);
    assert.equal(n, 1);
  });

  test('un jeton falsifiant un rôle dans ses métadonnées ne change rien', async () => {
    const r = await vendeur.transaction(async (c) => {
      await c.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: vendeur.id, role: 'super_admin', user_metadata: { role: 'super_admin' } })]);
      return (await c.query('select private.mon_role() as role')).rows[0].role;
    });
    assert.equal(r, 'seller');
  });

  test('l’historique ne peut être ni modifié ni effacé, même par le propriétaire des tables', async () => {
    const [{ id }] = await b.sql('select id from public.sales limit 1');
    for (const requete of [
      `update public.sales set total = 1 where id = '${id}'`, `delete from public.sales where id = '${id}'`,
      'update public.sale_items set quantity = 1', 'update public.payments set amount = 1',
      'delete from public.cash_movements', 'update public.stock_movements set delta = 1', 'delete from public.audit_logs',
      'truncate public.audit_logs', 'update public.price_history set amount = 1', 'update public.credits set initial_amount = 1',
    ]) await assert.rejects(b.sql(requete), refus('historique_protege'), requete);
  });
});
