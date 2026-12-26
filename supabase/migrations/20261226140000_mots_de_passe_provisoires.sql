-- Mots de passe provisoires : tant que le titulaire n'a pas choisi le sien,
-- la base lui refuse toute lecture et toute opération.

alter table public.profiles add column must_change_password boolean not null default false;

-- Empreinte du mot de passe provisoire, pour vérifier qu'il a réellement changé.
-- NULL = réinitialisation inachevée : la confirmation est refusée.
create table private.provisional_passwords (
  user_id     uuid primary key references public.profiles (id),
  fingerprint bytea
);

create function private.empreinte_mot_de_passe(p_user uuid) returns bytea
language sql stable set search_path = '' as $$
  select sha256(convert_to(encrypted_password, 'UTF8')) from auth.users where id = p_user
$$;

create or replace function private.mon_role() returns text
language sql stable security definer set search_path = '' as $$
  select role from public.profiles where id = auth.uid() and active and not must_change_password
$$;

create or replace function public.ma_session() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', p.id, 'nom', p.full_name, 'role', p.role, 'role_libelle', r.label, 'actif', p.active,
    'mot_de_passe_provisoire', p.must_change_password,
    'permissions', (select coalesce(jsonb_agg(permission), '[]') from public.role_permissions where role = p.role and granted))
  from public.profiles p join public.roles r on r.code = p.role where p.id = auth.uid()
$$;

create or replace function public.creer_profil(p_user_id uuid, p_full_name text, p_role text) returns void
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
  insert into public.profiles (id, full_name, role, created_by, must_change_password)
  values (p_user_id, btrim(p_full_name), p_role, auth.uid(), true);
  insert into private.provisional_passwords values (p_user_id, private.empreinte_mot_de_passe(p_user_id));
  perform private.auditer(auth.uid(), 'compte.creation', 'profiles', p_user_id, jsonb_build_object('role', p_role));
end $$;

-- Un administrateur n'agit que sur des vendeurs ; personne sur son propre compte.
create function private.exiger_droit_sur_compte(p_user_id uuid) returns uuid
language plpgsql set search_path = '' as $$
declare v_moi uuid := private.exiger_role('super_admin', 'admin'); v_role text;
begin
  select role into v_role from public.profiles where id = p_user_id;
  if v_role is null then
    perform private.refuser('compte_introuvable', 'Compte introuvable.');
  end if;
  if v_role <> 'seller' then
    perform private.exiger_role('super_admin');
  end if;
  if p_user_id = v_moi then
    perform private.refuser('compte_personnel', 'Changez votre propre mot de passe depuis « Mon compte ».');
  end if;
  return v_moi;
end $$;

-- Réinitialisation, étape 1 : bloque le compte AVANT le changement du mot de passe.
-- Si la suite échoue, le compte reste bloqué et il suffit de recommencer.
create function public.commencer_reinitialisation(p_user_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare v_moi uuid;
begin
  perform pg_advisory_xact_lock(hashtext('awm.comptes'));
  v_moi := private.exiger_droit_sur_compte(p_user_id);
  update public.profiles set must_change_password = true where id = p_user_id;
  insert into private.provisional_passwords values (p_user_id, null)
  on conflict (user_id) do update set fingerprint = null;
  perform private.auditer(v_moi, 'compte.reinitialisation', 'profiles', p_user_id);
end $$;

-- Étape 2 : retient l'empreinte du mot de passe provisoire.
create function public.terminer_reinitialisation(p_user_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.exiger_droit_sur_compte(p_user_id);
  update private.provisional_passwords set fingerprint = private.empreinte_mot_de_passe(p_user_id) where user_id = p_user_id;
end $$;

-- Appelée par le titulaire après avoir choisi son mot de passe.
create function public.confirmer_mot_de_passe() returns void
language plpgsql security definer set search_path = '' as $$
declare v_moi uuid := auth.uid(); v_provisoire bytea;
begin
  perform from public.profiles where id = v_moi and active and must_change_password for update;
  if not found then
    raise exception using errcode = '42501', message = 'Vous n''avez pas le droit d''effectuer cette opération.', detail = 'acces_refuse';
  end if;
  select fingerprint into v_provisoire from private.provisional_passwords where user_id = v_moi;
  if v_provisoire is null then
    perform private.refuser('reinitialisation_inachevee', 'Demandez un nouveau mot de passe provisoire à un responsable.');
  end if;
  if v_provisoire = private.empreinte_mot_de_passe(v_moi) then
    perform private.refuser('mot_de_passe_inchange', 'Choisissez d''abord un nouveau mot de passe.');
  end if;
  delete from private.provisional_passwords where user_id = v_moi;
  update public.profiles set must_change_password = false where id = v_moi;
  perform private.auditer(v_moi, 'compte.mot_de_passe_choisi', 'profiles', v_moi);
end $$;

revoke all on private.provisional_passwords from public, anon, authenticated, service_role;
revoke execute on function private.empreinte_mot_de_passe, private.exiger_droit_sur_compte from public, anon, authenticated, service_role;
revoke execute on function public.commencer_reinitialisation, public.terminer_reinitialisation, public.confirmer_mot_de_passe
  from public, anon, service_role;
grant execute on function public.commencer_reinitialisation, public.terminer_reinitialisation, public.confirmer_mot_de_passe to authenticated;
