-- Coordonnées imprimées sur les reçus et liste des clients avec leurs dettes.

-- Une seule ligne. Vide = pas encore communiqué : rien n'est inventé.
create table public.depot (
  id      boolean primary key default true check (id),
  name    text not null check (length(btrim(name)) between 2 and 120),
  address text check (length(address) <= 200),
  phone   text check (length(phone) <= 60),
  legal   text check (length(legal) <= 300),
  footer  text check (length(footer) <= 200)
);
insert into public.depot (name) values ('American Water');

alter table public.depot enable row level security;
revoke all on public.depot from public, anon, authenticated, service_role;
grant select on public.depot to authenticated;
create policy lecture on public.depot for select to authenticated using ((select private.mon_role()) is not null);

create function public.enregistrer_depot(p_name text, p_address text, p_phone text, p_legal text, p_footer text) returns void
language plpgsql security definer set search_path = '' as $$
declare v_moi uuid := private.exiger_role('super_admin'); v_avant jsonb; v_apres jsonb;
begin
  if length(btrim(coalesce(p_name, ''))) not between 2 and 120 then
    perform private.refuser('nom_invalide', 'Indiquez le nom du dépôt.');
  end if;
  if length(p_address) > 200 or length(p_phone) > 60 or length(p_legal) > 300 or length(p_footer) > 200 then
    perform private.refuser('texte_trop_long', 'Un des textes est trop long pour un reçu.');
  end if;
  select to_jsonb(d) - 'id' into v_avant from public.depot d for update;
  update public.depot d set name = btrim(p_name), address = nullif(btrim(p_address), ''), phone = nullif(btrim(p_phone), ''),
    legal = nullif(btrim(p_legal), ''), footer = nullif(btrim(p_footer), '')
  where id returning to_jsonb(d) - 'id' into v_apres;
  perform private.auditer(v_moi, 'depot.modification', 'depot', null, jsonb_build_object('avant', v_avant, 'apres', v_apres));
end $$;

-- SECURITY INVOKER : la RLS s'applique. Les dettes sont en texte, par devise, jamais additionnées entre elles.
create function public.lister_clients(p_recherche text default '', p_debiteurs boolean default false,
  p_client_id uuid default null, p_debut integer default 0, p_nombre integer default 30) returns jsonb
language plpgsql stable security invoker set search_path = '' as $$
declare
  v_texte text := lower(btrim(coalesce(p_recherche, '')));
  v_numero text := replace(v_texte, ' ', '');
  v_jour date := (now() at time zone 'Africa/Kinshasa')::date;
begin
  if private.mon_role() is null then
    raise exception using errcode = '42501', message = 'Vous n''avez pas le droit d''effectuer cette opération.', detail = 'acces_refuse';
  end if;
  return (select coalesce(jsonb_agg(to_jsonb(l) order by lower(l.nom), l.id), '[]') from (
    select c.id, c.name as nom, c.phone as telephone, c.address as adresse, c.notes, c.active as actif,
      coalesce(d.dettes, '{}') as dettes, coalesce(d.en_retard, false) as en_retard
    from public.customers c
    left join lateral (
      select jsonb_object_agg(x.currency, x.reste::text) as dettes, bool_or(x.retard) as en_retard
      from (select k.currency, sum(k.remaining) as reste, coalesce(bool_or(k.due_date < v_jour), false) as retard
        from public.credits k where k.customer_id = c.id and k.remaining > 0 group by k.currency) x
    ) d on true
    where (p_client_id is null or c.id = p_client_id)
      and (not coalesce(p_debiteurs, false) or d.dettes is not null)
      and (v_texte = '' or strpos(lower(c.name), v_texte) > 0 or strpos(replace(c.phone, ' ', ''), v_numero) > 0)
    order by lower(c.name), c.id
    offset greatest(coalesce(p_debut, 0), 0) limit least(greatest(coalesce(p_nombre, 30), 1), 100)) l);
end $$;

revoke execute on function public.enregistrer_depot, public.lister_clients from public, anon, service_role;
grant execute on function public.enregistrer_depot, public.lister_clients to authenticated;
