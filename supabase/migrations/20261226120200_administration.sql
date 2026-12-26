-- Comptes, permissions, prix, fiches.

-- Premier super administrateur : appelable seulement depuis l'éditeur SQL de
-- Supabase (aucun droit accordé à l'API), et une seule fois.
create function private.creer_premier_super_admin(p_email text, p_full_name text) returns uuid
language plpgsql set search_path = '' as $$
declare v_id uuid;
begin
  perform pg_advisory_xact_lock(hashtext('awm.comptes'));
  if exists (select from public.profiles where role = 'super_admin') then
    perform private.refuser('deja_cree', 'Un super administrateur existe déjà.');
  end if;
  select id into v_id from auth.users where lower(email) = lower(btrim(p_email));
  if v_id is null then
    perform private.refuser('compte_introuvable', 'Aucun compte de connexion avec cette adresse.');
  end if;
  insert into public.profiles (id, full_name, role) values (v_id, btrim(p_full_name), 'super_admin');
  perform private.auditer(v_id, 'compte.premier_super_admin', 'profiles', v_id);
  return v_id;
end $$;

-- Un administrateur ne crée que des vendeurs ; un super administrateur, tout rôle.
create function public.verifier_creation_compte(p_role text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if p_role = 'seller' then
    perform private.exiger_role('super_admin', 'admin');
  elsif p_role in ('admin', 'super_admin') then
    perform private.exiger_role('super_admin');
  else
    perform private.exiger_role('super_admin', 'admin');
    perform private.refuser('role_invalide', 'Rôle invalide.');
  end if;
end $$;

-- Appelée par la fonction « creer-compte » avec l'identité du responsable.
create function public.creer_profil(p_user_id uuid, p_full_name text, p_role text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform pg_advisory_xact_lock(hashtext('awm.comptes'));
  perform public.verifier_creation_compte(p_role);
  if not exists (select from auth.users where id = p_user_id) then
    perform private.refuser('compte_introuvable', 'Compte de connexion introuvable.');
  end if;
  if exists (select from public.profiles where id = p_user_id) then
    perform private.refuser('profil_existant', 'Ce compte a déjà un profil.');
  end if;
  insert into public.profiles (id, full_name, role, created_by)
  values (p_user_id, btrim(p_full_name), p_role, auth.uid());
  perform private.auditer(auth.uid(), 'compte.creation', 'profiles', p_user_id, jsonb_build_object('role', p_role));
end $$;

create function public.modifier_compte(p_user_id uuid, p_full_name text, p_role text, p_active boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare v_moi uuid; v public.profiles;
begin
  -- Le verrou empêche deux super administrateurs de se retirer mutuellement le rôle.
  perform pg_advisory_xact_lock(hashtext('awm.comptes'));
  v_moi := private.exiger_role('super_admin', 'admin');
  select * into v from public.profiles where id = p_user_id;
  if v.id is null then
    perform private.refuser('compte_introuvable', 'Compte introuvable.');
  end if;
  if p_role is null or p_active is null or not exists (select from public.roles where code = p_role) then
    perform private.refuser('role_invalide', 'Rôle ou état invalide.');
  end if;
  if private.mon_role() <> 'super_admin' and (v.role <> 'seller' or p_role <> 'seller') then
    perform private.exiger_role('super_admin');
  end if;
  if p_user_id = v_moi and (p_role, p_active) is distinct from (v.role, v.active) then
    perform private.refuser('compte_personnel', 'Vous ne pouvez pas modifier votre propre rôle ni désactiver votre compte.');
  end if;
  update public.profiles set full_name = btrim(p_full_name), role = p_role, active = p_active where id = p_user_id;
  perform private.auditer(v_moi, 'compte.modification', 'profiles', p_user_id, jsonb_build_object(
    'avant', jsonb_build_object('nom', v.full_name, 'role', v.role, 'actif', v.active),
    'apres', jsonb_build_object('nom', btrim(p_full_name), 'role', p_role, 'actif', p_active)));
end $$;

create function public.definir_permission(p_role text, p_permission text, p_granted boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare v_moi uuid := private.exiger_role('super_admin');
begin
  update public.role_permissions set granted = p_granted where role = p_role and permission = p_permission;
  if not found then
    perform private.refuser('permission_inconnue', 'Cette permission n''est pas modifiable.');
  end if;
  perform private.auditer(v_moi, 'permission.modification', 'role_permissions', null,
    jsonb_build_object('role', p_role, 'permission', p_permission, 'accordee', p_granted));
end $$;

create function private.prix(p_product uuid, p_unit text, p_currency text, p_at timestamptz) returns numeric
language sql stable set search_path = '' as $$
  select amount from public.price_history
  where product_id = p_product and unit = p_unit and currency = p_currency and valid_from <= p_at
  order by id desc limit 1
$$;

create function public.definir_prix(p_product_id uuid, p_unit text, p_currency text, p_amount numeric) returns void
language plpgsql security definer set search_path = '' as $$
declare v_moi uuid := private.exiger_role('super_admin', 'admin'); v_avant numeric;
begin
  perform private.exiger_montant(p_amount, p_currency);
  if p_unit is null or p_unit not in ('pack', 'bottle') then
    perform private.refuser('unite_invalide', 'Unité invalide.');
  end if;
  perform from public.products where id = p_product_id for update; -- un changement de prix à la fois
  if not found then
    perform private.refuser('produit_introuvable', 'Produit introuvable.');
  end if;
  v_avant := private.prix(p_product_id, p_unit, p_currency, 'infinity');
  insert into public.price_history (product_id, unit, currency, amount, created_by)
  values (p_product_id, p_unit, p_currency, p_amount, v_moi);
  perform private.auditer(v_moi, 'prix.modification', 'products', p_product_id,
    jsonb_build_object('unite', p_unit, 'devise', p_currency, 'avant', v_avant::text, 'apres', p_amount::text));
end $$;

-- Fiches : l'identifiant vient du client, un renvoi ne crée donc pas de doublon.
create function public.enregistrer_client(p_id uuid, p_name text, p_phone text default null,
  p_address text default null, p_notes text default null, p_active boolean default true) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_moi uuid := private.exiger_role('super_admin', 'admin', 'seller');
begin
  insert into public.customers (id, name, phone, address, notes, active, created_by)
  values (p_id, btrim(p_name), nullif(btrim(p_phone), ''), nullif(btrim(p_address), ''), nullif(btrim(p_notes), ''), p_active, v_moi)
  on conflict (id) do nothing;
  if found then
    perform private.auditer(v_moi, 'client.creation', 'customers', p_id);
  elsif private.mon_role() <> 'seller' then
    update public.customers set name = btrim(p_name), phone = nullif(btrim(p_phone), ''),
      address = nullif(btrim(p_address), ''), notes = nullif(btrim(p_notes), ''), active = p_active
    where id = p_id;
    perform private.auditer(v_moi, 'client.modification', 'customers', p_id);
  elsif not exists (select from public.customers where id = p_id and created_by = v_moi and name = btrim(p_name)) then
    perform private.exiger_role('super_admin', 'admin'); -- un vendeur crée une fiche mais ne la modifie pas
  end if;
  return p_id;
end $$;

create function public.enregistrer_fournisseur(p_id uuid, p_name text, p_phone text default null,
  p_notes text default null, p_active boolean default true) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_moi uuid := private.exiger_role('super_admin', 'admin');
begin
  insert into public.suppliers (id, name, phone, notes, active, created_by)
  values (p_id, btrim(p_name), nullif(btrim(p_phone), ''), nullif(btrim(p_notes), ''), p_active, v_moi)
  on conflict (id) do update set name = excluded.name, phone = excluded.phone, notes = excluded.notes, active = excluded.active;
  perform private.auditer(v_moi, 'fournisseur.enregistrement', 'suppliers', p_id);
  return p_id;
end $$;

create function public.enregistrer_categorie_depense(p_id uuid, p_name text, p_active boolean default true) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_moi uuid := private.exiger_role('super_admin', 'admin');
begin
  insert into public.expense_categories values (p_id, btrim(p_name), p_active)
  on conflict (id) do update set name = excluded.name, active = excluded.active;
  perform private.auditer(v_moi, 'categorie.enregistrement', 'expense_categories', p_id);
  return p_id;
end $$;
