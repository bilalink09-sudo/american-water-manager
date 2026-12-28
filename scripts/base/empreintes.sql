-- Une ligne JSON par table et par famille d'objets : nombre et empreinte.
-- Exécuté à la sauvegarde puis après restauration ; les deux résultats doivent être identiques.
set timezone = 'UTC';
set datestyle = 'ISO';
set search_path = '';

select format('select json_build_object(''objet'', %L, ''nombre'', count(*), ''empreinte'', md5(coalesce(string_agg(md5(t::text), '''' order by md5(t::text) collate "C"), ''''))) from %I.%I t',
  n.nspname || '.' || c.relname, n.nspname, c.relname)
from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid = c.relnamespace
where n.nspname in ('public', 'private', 'supabase_migrations') and c.relkind = 'r'
order by 1 \gexec

-- Comptes de connexion : seulement les colonnes communes à toutes les versions de Supabase Auth.
select json_build_object('objet', 'auth.users', 'nombre', count(*),
  'empreinte', md5(coalesce(string_agg(concat_ws('|', id, email, encrypted_password), ',' order by id), ''))) from auth.users;
select json_build_object('objet', 'auth.identities', 'nombre', count(*),
  'empreinte', md5(coalesce(string_agg(concat_ws('|', user_id, provider), ',' order by user_id, provider collate "C"), ''))) from auth.identities;

-- Un compteur avance même hors de la vue figée : sa valeur exacte peut différer après une vente
-- simultanée. Il doit seulement ne jamais être en retard sur les lignes (0 = correct).
select format('select json_build_object(''objet'', %L, ''nombre'', (select count(*) from %I.%I t where t.%I > (select case when is_called then last_value else 0 end from %s)), ''empreinte'', '''')',
  'compteur ' || n.nspname || '.' || c.relname, n.nspname, c.relname, a.attname, pg_catalog.pg_get_serial_sequence(format('%I.%I', n.nspname, c.relname), a.attname))
from pg_catalog.pg_attribute a join pg_catalog.pg_class c on c.oid = a.attrelid join pg_catalog.pg_namespace n on n.oid = c.relnamespace
where n.nspname in ('public', 'private') and c.relkind = 'r' and a.attidentity <> ''
order by 1 \gexec

-- Structure, règles et droits : une restauration qui ouvrirait un accès serait détectée ici.
with espaces as (
  select oid, nspname from pg_catalog.pg_namespace where nspname in ('public', 'private')
), objets (famille, texte) as (
  select 'fonctions', pg_catalog.pg_get_functiondef(p.oid) from pg_catalog.pg_proc p join espaces e on e.oid = p.pronamespace
  union all
  select 'déclencheurs', pg_catalog.pg_get_triggerdef(t.oid) || t.tgenabled::text
    from pg_catalog.pg_trigger t join pg_catalog.pg_class c on c.oid = t.tgrelid join espaces e on e.oid = c.relnamespace where not t.tgisinternal
  union all
  -- PostgreSQL regroupe autrement les parenthèses d'une condition restaurée : elles sont ignorées.
  select 'contraintes', concat_ws('|', k.conrelid::regclass, k.conname, translate(pg_catalog.pg_get_constraintdef(k.oid), '()', ''), k.convalidated)
    from pg_catalog.pg_constraint k join espaces e on e.oid = k.connamespace
  union all
  select 'index', pg_catalog.pg_get_indexdef(i.indexrelid)
    from pg_catalog.pg_index i join pg_catalog.pg_class c on c.oid = i.indrelid join espaces e on e.oid = c.relnamespace
  union all
  select 'politiques', concat_ws('|', schemaname, tablename, policyname, permissive, roles, cmd, qual, with_check)
    from pg_catalog.pg_policies where schemaname in ('public', 'private')
  union all
  select 'colonnes', concat_ws('|', a.attrelid::regclass, a.attname, pg_catalog.format_type(a.atttypid, a.atttypmod), a.attnotnull, a.attidentity,
      a.attgenerated, pg_catalog.pg_get_expr(d.adbin, d.adrelid))
    from pg_catalog.pg_attribute a join pg_catalog.pg_class c on c.oid = a.attrelid and c.relkind in ('r', 'v') join espaces e on e.oid = c.relnamespace
    left join pg_catalog.pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum where a.attnum > 0 and not a.attisdropped
  union all
  select 'RLS', concat_ws('|', c.oid::regclass, c.relrowsecurity, c.relforcerowsecurity)
    from pg_catalog.pg_class c join espaces e on e.oid = c.relnamespace where c.relkind = 'r'
  union all
  select 'droits', concat_ws('|', o.nom, case d.grantee when 0 then 'public' else pg_catalog.pg_get_userbyid(d.grantee) end, d.privilege_type)
    from (
      select c.oid::regclass::text as nom, coalesce(c.relacl, pg_catalog.acldefault(case c.relkind when 'S' then 's' else 'r' end::"char", c.relowner)) as acl, c.relowner as proprietaire
        from pg_catalog.pg_class c join espaces e on e.oid = c.relnamespace where c.relkind in ('r', 'v', 'S')
      union all
      select p.oid::regprocedure::text, coalesce(p.proacl, pg_catalog.acldefault('f', p.proowner)), p.proowner
        from pg_catalog.pg_proc p join espaces e on e.oid = p.pronamespace
      union all
      select 'schéma private', coalesce(n.nspacl, pg_catalog.acldefault('n', n.nspowner)), n.nspowner from pg_catalog.pg_namespace n where nspname = 'private'
    ) o, pg_catalog.aclexplode(o.acl) d where d.grantee <> o.proprietaire
  union all
  select 'droits de colonnes', concat_ws('|', a.attrelid::regclass, a.attname, pg_catalog.pg_get_userbyid(d.grantee), d.privilege_type)
    from pg_catalog.pg_attribute a join pg_catalog.pg_class c on c.oid = a.attrelid join espaces e on e.oid = c.relnamespace, pg_catalog.aclexplode(a.attacl) d
)
select json_build_object('objet', famille, 'nombre', count(*), 'empreinte', md5(string_agg(md5(texte), '' order by md5(texte) collate "C")))
from objets group by famille order by famille;

select json_build_object('objet', 'incohérences', 'nombre', count(*), 'empreinte', '') from private.anomalies();
