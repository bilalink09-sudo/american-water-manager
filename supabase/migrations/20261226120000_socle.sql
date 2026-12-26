-- Socle : droits par défaut, comptes, permissions, audit, idempotence.

-- Supabase accorde par défaut l'accès aux nouveaux objets de « public ».
-- On retire ces droits : chaque accès est ensuite accordé explicitement.
alter default privileges in schema public revoke all on tables from anon, authenticated, service_role;
alter default privileges in schema public revoke all on sequences from anon, authenticated, service_role;
alter default privileges in schema public revoke all on functions from anon, authenticated, service_role;
alter default privileges revoke execute on functions from public;

-- Schéma interne, jamais exposé par l'API.
create schema private;
revoke all on schema private from public;

-- ------------------------------------------------------------------ comptes

create table public.roles (
  code  text primary key check (code in ('super_admin', 'admin', 'seller')),
  label text not null
);
insert into public.roles values
  ('super_admin', 'Super administrateur'), ('admin', 'Administrateur'), ('seller', 'Vendeur');

create table public.profiles (
  id         uuid primary key references auth.users (id) on delete restrict,
  full_name  text not null check (length(btrim(full_name)) between 2 and 120),
  role       text not null references public.roles (code),
  active     boolean not null default true,
  created_by uuid references public.profiles (id),
  created_at timestamptz not null default now()
);

-- Permissions activables. Les règles fixes sont dans les fonctions ; seule une
-- permission inscrite ici peut être modifiée.
create table public.role_permissions (
  role       text not null references public.roles (code),
  permission text not null,
  granted    boolean not null,
  primary key (role, permission),
  check ((role, permission) in (('seller', 'remboursement.encaisser')))
);
insert into public.role_permissions values ('seller', 'remboursement.encaisser', false);

create table public.audit_logs (
  id          bigint generated always as identity primary key,
  occurred_at timestamptz not null default now(),
  user_id     uuid references public.profiles (id),
  action      text not null,
  entity      text not null,
  entity_id   uuid,
  details     jsonb not null default '{}'
);
create index on public.audit_logs (occurred_at desc);
create index on public.audit_logs (entity, entity_id);

create table private.idempotency_keys (
  key          uuid primary key,
  user_id      uuid not null references public.profiles (id),
  operation    text not null,
  request_hash text not null,
  result       jsonb,
  created_at   timestamptz not null default now()
);

create table private.reference_counters (
  prefix text not null,
  year   integer not null,
  last   integer not null,
  primary key (prefix, year)
);

-- ------------------------------------------------------- fonctions communes

-- Refus métier : message affichable à l'utilisateur, code stable dans DETAIL.
create function private.refuser(p_code text, p_message text) returns void
language plpgsql set search_path = '' as $$
begin
  raise exception using errcode = 'P0001', message = p_message, detail = p_code;
end $$;

-- Rôle de l'appelant ; NULL si non connecté, sans profil ou désactivé.
create function private.mon_role() returns text
language sql stable security definer set search_path = '' as $$
  select role from public.profiles where id = auth.uid() and active
$$;

-- Première instruction de chaque opération : exige un compte actif et un des
-- rôles donnés. Renvoie l'identifiant de l'appelant.
create function private.exiger_role(variadic p_roles text[]) returns uuid
language plpgsql stable set search_path = '' as $$
declare v_role text := private.mon_role();
begin
  if v_role is null or not (v_role = any (p_roles)) then
    raise exception using errcode = '42501',
      message = 'Vous n''avez pas le droit d''effectuer cette opération.', detail = 'acces_refuse';
  end if;
  return auth.uid();
end $$;

create function private.motif(p_reason text) returns text
language plpgsql immutable set search_path = '' as $$
begin
  if length(btrim(coalesce(p_reason, ''))) < 3 then
    perform private.refuser('motif_requis', 'Indiquez un motif.');
  end if;
  return btrim(p_reason);
end $$;

create function private.auditer(p_user uuid, p_action text, p_entity text, p_id uuid, p_details jsonb default '{}')
returns void language sql set search_path = '' as $$
  insert into public.audit_logs (user_id, action, entity, entity_id, details)
  values (p_user, p_action, p_entity, p_id, coalesce(p_details, '{}'))
$$;

create function private.jour(p_at timestamptz) returns date
language sql stable set search_path = '' as $$
  select (p_at at time zone 'Africa/Kinshasa')::date
$$;

-- Référence continue par année (V-2026-000001). Le compteur est annulé avec la
-- transaction : aucun trou.
create function private.reference(p_prefix text) returns text
language plpgsql set search_path = '' as $$
declare v_year integer := extract(year from private.jour(now())); v_n integer;
begin
  insert into private.reference_counters as c values (p_prefix, v_year, 1)
  on conflict (prefix, year) do update set last = c.last + 1
  returning last into v_n;
  return format('%s-%s-%s', p_prefix, v_year, lpad(v_n::text, 6, '0'));
end $$;

-- Montant fini, sans excès de décimales (0 en CDF, 2 en USD). NaN échoue à « < 1e15 ».
create function private.montant_valide(p_amount numeric, p_currency text) returns boolean
language sql immutable set search_path = '' as $$
  select coalesce(
    p_currency in ('CDF', 'USD') and p_amount > -1e15 and p_amount < 1e15
    and p_amount = round(p_amount, case p_currency when 'CDF' then 0 else 2 end), false)
$$;

create function private.exiger_montant(p_amount numeric, p_currency text, p_min_exclu boolean default true) returns void
language plpgsql immutable set search_path = '' as $$
begin
  if p_currency is null or p_currency not in ('CDF', 'USD') then
    perform private.refuser('devise_invalide', 'Devise invalide.');
  end if;
  if not private.montant_valide(p_amount, p_currency) or p_amount < 0 or (p_min_exclu and p_amount = 0) then
    perform private.refuser('montant_invalide', 'Montant invalide.');
  end if;
end $$;

-- Idempotence : NULL si l'opération est nouvelle, sinon son résultat initial.
-- Deux envois simultanés de la même clé s'attendent sur la clé primaire.
create function private.idem_debut(p_key uuid, p_user uuid, p_operation text, p_request jsonb) returns jsonb
language plpgsql set search_path = '' as $$
declare v_hash text := md5(p_request::text); v private.idempotency_keys;
begin
  if p_key is null then
    perform private.refuser('cle_requise', 'Clé d''opération manquante.');
  end if;
  insert into private.idempotency_keys (key, user_id, operation, request_hash)
  values (p_key, p_user, p_operation, v_hash) on conflict (key) do nothing;
  if found then return null; end if;

  select * into v from private.idempotency_keys where key = p_key;
  if (v.user_id, v.operation, v.request_hash) is distinct from (p_user, p_operation, v_hash) then
    perform private.refuser('cle_reutilisee', 'Cette clé a déjà servi pour une autre opération.');
  end if;
  return v.result;
end $$;

create function private.idem_fin(p_key uuid, p_result jsonb) returns jsonb
language sql set search_path = '' as $$
  update private.idempotency_keys set result = p_result where key = p_key returning result
$$;

-- Historique protégé, y compris contre le propriétaire des tables : pas de
-- suppression, et seules les colonnes passées en argument sont modifiables.
create function private.proteger_historique() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and tg_nargs > 0
     and to_jsonb(new) - tg_argv[0:tg_nargs - 1] = to_jsonb(old) - tg_argv[0:tg_nargs - 1] then
    return new;
  end if;
  raise exception using errcode = '42501', detail = 'historique_protege',
    message = format('Historique protégé : %s interdit sur %s.', tg_op, tg_table_name);
end $$;

create function private.poser_protection(p_table regclass, variadic p_modifiables text[] default '{}') returns void
language plpgsql set search_path = '' as $$
begin
  execute format('create trigger historique before update or delete on %s for each row execute function private.proteger_historique(%s)',
    p_table, (select string_agg(quote_literal(c), ',') from unnest(p_modifiables) c));
  execute format('create trigger historique_vidage before truncate on %s for each statement execute function private.proteger_historique()', p_table);
end $$;

select private.poser_protection('public.audit_logs');
