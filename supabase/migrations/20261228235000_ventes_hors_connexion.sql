-- Ventes au comptant faites hors connexion (décision Q7) : envoi sans doublon,
-- refus conservés par le serveur, résolution par un responsable.

create table public.refused_sales (
  id             uuid primary key, -- clé d'idempotence de la vente
  user_id        uuid not null references public.profiles (id),
  currency       text not null check (currency in ('CDF', 'USD')),
  expected_total numeric not null, -- écriture d'origine conservée : elle entre dans l'empreinte de la vente
  items          jsonb not null check (octet_length(items::text) < 10000),
  customer_id    uuid references public.customers (id),
  sold_at        timestamptz not null,
  code           text not null,
  message        text not null,
  created_at     timestamptz not null default now(),
  resolved_at    timestamptz,
  resolved_by    uuid references public.profiles (id),
  decision       text check (decision in ('recorded', 'dismissed')),
  reason         text,
  check ((resolved_at is null) = (decision is null)),
  check (decision is distinct from 'dismissed' or reason is not null)
);
create index on public.refused_sales (user_id) where resolved_at is null;
select private.poser_protection('public.refused_sales', 'code', 'message', 'resolved_at', 'resolved_by', 'decision', 'reason');
alter table public.refused_sales enable row level security;
revoke all on public.refused_sales from public, anon, authenticated, service_role;
grant select on public.refused_sales to authenticated;
create policy lecture on public.refused_sales for select to authenticated
  using ((select private.mon_role()) in ('super_admin', 'admin')
    or ((select private.mon_role()) is not null and user_id = (select auth.uid())));

-- Corps inchangé de enregistrer_vente, pour un vendeur donné : un responsable peut
-- ainsi enregistrer une vente refusée au nom de la personne qui l'a faite.
create function private.vendre(p_moi uuid, p_cle uuid, p_kind text, p_currency text, p_items jsonb, p_expected_total numeric,
  p_customer_id uuid, p_paid numeric, p_due_date date, p_sold_at timestamptz) returns jsonb
language plpgsql set search_path = '' as $$
declare
  v_deja jsonb; v_at timestamptz := coalesce(p_sold_at, now());
  v_lignes jsonb := '[]'; v_total numeric := 0; v_paye numeric; v_prix numeric;
  v_id uuid; v_ref text; v_caisse uuid; v_paiement uuid; v_recu text; a record; u record;
begin
  v_deja := private.idem_debut(p_cle, p_moi, 'vente', jsonb_build_array(p_kind, p_currency, p_items, p_expected_total,
    p_customer_id, p_paid, p_due_date, p_sold_at));
  if v_deja is not null then return v_deja; end if;

  if p_kind is null or p_kind not in ('cash', 'credit') then
    perform private.refuser('type_invalide', 'Type de vente invalide.');
  end if;
  if p_kind = 'credit' and p_customer_id is null then
    perform private.refuser('client_requis', 'Une vente à crédit exige un client identifié.');
  end if;
  if p_customer_id is not null and not exists (select from public.customers where id = p_customer_id and active) then
    perform private.refuser('client_introuvable', 'Client introuvable ou désactivé.');
  end if;
  if p_sold_at is not null then
    if p_kind <> 'cash' then
      perform private.refuser('credit_hors_connexion', 'Une vente à crédit exige une connexion.');
    end if;
    if p_sold_at > now() + interval '5 minutes' then
      perform private.refuser('date_invalide', 'La date de la vente est dans le futur.');
    end if;
  end if;
  perform private.exiger_montant(p_expected_total, p_currency);

  -- Prix en vigueur au moment de la vente.
  for a in select * from private.lire_articles(p_items) loop
    for u in select * from (values ('pack', a.packs, a.bottles_per_pack), ('bottle', a.bottles, 1)) x (unit, qty, size) where qty > 0 loop
      v_prix := private.prix(a.product_id, u.unit, p_currency, v_at);
      if v_prix is null then
        perform private.refuser('prix_absent', format('Aucun prix défini en %s.', case p_currency when 'CDF' then 'FC' else p_currency end));
      end if;
      v_total := v_total + v_prix * u.qty;
      v_lignes := v_lignes || jsonb_build_object('product_id', a.product_id, 'unit', u.unit, 'quantity', u.qty,
        'bottles', u.qty * u.size, 'unit_price', v_prix::text);
    end loop;
  end loop;
  if v_total <> p_expected_total then
    perform private.refuser('total_different', format('Le total a changé : %s. Vérifiez la vente avant de la valider.', v_total));
  end if;

  v_paye := case p_kind when 'cash' then coalesce(p_paid, v_total) else coalesce(p_paid, 0) end;
  perform private.exiger_montant(v_paye, p_currency, false);
  if v_paye > v_total or (p_kind = 'cash' and v_paye <> v_total) then
    perform private.refuser('paiement_invalide', 'Le montant payé ne correspond pas à la vente.');
  end if;

  perform private.exiger_cloture_precedente(p_moi, private.jour(v_at));
  if v_paye > 0 then
    v_caisse := private.ma_caisse(p_moi, p_currency, v_at);
  end if;

  v_ref := private.reference('V');
  insert into public.sales (reference, kind, customer_id, currency, total, paid_at_sale, sold_at, offline, sold_by)
  values (v_ref, p_kind, p_customer_id, p_currency, v_total, v_paye, v_at, p_sold_at is not null, p_moi) returning id into v_id;
  insert into public.sale_items (sale_id, product_id, unit, quantity, bottles, unit_price)
  select v_id, l.* from jsonb_to_recordset(v_lignes) l (product_id uuid, unit text, quantity integer, bottles integer, unit_price numeric);

  for a in select product_id, sum(bottles)::integer as n from public.sale_items where sale_id = v_id group by 1 order by 1 loop
    perform private.mouvement_stock(a.product_id, -a.n, 'sale', p_moi, p_sale => v_id);
  end loop;

  if v_paye < v_total then
    insert into public.credits (sale_id, customer_id, currency, initial_amount, due_date)
    values (v_id, p_customer_id, p_currency, v_total - v_paye, p_due_date);
  end if;
  if v_paye > 0 then
    v_recu := private.reference('R');
    insert into public.payments (reference, kind, sale_id, currency, amount, debt_after, received_by, paid_at)
    values (v_recu, 'sale', v_id, p_currency, v_paye, v_total - v_paye, p_moi, v_at) returning id into v_paiement;
    perform private.mouvement_caisse(v_caisse, p_currency, v_paye, 'sale', p_moi,
      jsonb_build_object('sale_id', v_id, 'payment_id', v_paiement));
  end if;

  perform private.auditer(p_moi, 'vente.creation', 'sales', v_id, jsonb_build_object('reference', v_ref, 'type', p_kind,
    'total', v_total::text, 'paye', v_paye::text, 'devise', p_currency, 'hors_connexion', p_sold_at is not null));
  return private.idem_fin(p_cle, jsonb_build_object('id', v_id, 'reference', v_ref, 'recu', v_recu, 'devise', p_currency,
    'total', v_total::numeric(18, 2)::text, 'paye', v_paye::numeric(18, 2)::text, 'reste', (v_total - v_paye)::numeric(18, 2)::text));
end $$;

create or replace function public.enregistrer_vente(p_cle uuid, p_kind text, p_currency text, p_items jsonb, p_expected_total numeric,
  p_customer_id uuid default null, p_paid numeric default null, p_due_date date default null,
  p_sold_at timestamptz default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_moi uuid := private.exiger_role('super_admin', 'admin', 'seller');
begin
  return private.vendre(v_moi, p_cle, p_kind, p_currency, p_items, p_expected_total, p_customer_id, p_paid, p_due_date, p_sold_at);
end $$;

-- Essaie d'enregistrer une vente différée. Un refus métier annule tout et devient un résultat.
create function private.tenter_vente(p_moi uuid, p_cle uuid, p_currency text, p_items jsonb, p_expected_total numeric,
  p_customer_id uuid, p_sold_at timestamptz) returns jsonb
language plpgsql set search_path = '' as $$
declare v_code text; v_message text; v jsonb;
begin
  return jsonb_build_object('etat', 'enregistree')
    || private.vendre(p_moi, p_cle, 'cash', p_currency, p_items, p_expected_total, p_customer_id, null, null, p_sold_at);
exception when raise_exception then
  get stacked diagnostics v_code = pg_exception_detail, v_message = message_text;
  if v_code = 'cle_reutilisee' then
    -- La vente avait été envoyée en ligne, sans heure déclarée, et seule la réponse s'était perdue.
    select result into v from private.idempotency_keys where key = p_cle and user_id = p_moi and operation = 'vente'
      and request_hash = md5(jsonb_build_array('cash', p_currency, p_items, p_expected_total, p_customer_id, null::numeric, null::date, null::timestamptz)::text);
    if v is not null then return jsonb_build_object('etat', 'enregistree') || v; end if;
  end if;
  return jsonb_build_object('etat', 'refusee', 'code', v_code, 'message', v_message);
end $$;

-- Envoi d'une vente en attente sur un appareil. Rejouable sans risque : renvoie l'état connu.
create function public.synchroniser_vente(p_cle uuid, p_currency text, p_items jsonb, p_expected_total numeric,
  p_customer_id uuid, p_sold_at timestamptz) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_moi uuid := private.exiger_role('super_admin', 'admin', 'seller'); r public.refused_sales; v jsonb;
begin
  if p_cle is null then
    perform private.refuser('cle_requise', 'Clé d''opération manquante.');
  end if;
  perform private.exiger_montant(p_expected_total, p_currency);
  if p_sold_at is null or not isfinite(p_sold_at) or p_items is null or octet_length(p_items::text) >= 10000 then
    perform private.refuser('vente_invalide', 'Vente différée invalide.');
  end if;
  select * into r from public.refused_sales where id = p_cle for update;
  if r.id is not null then
    if (r.user_id, r.currency, r.expected_total, r.items, r.sold_at)
      is distinct from (v_moi, p_currency, p_expected_total, p_items, p_sold_at) then
      perform private.refuser('cle_reutilisee', 'Cette clé a déjà servi pour une autre opération.');
    end if;
    if r.decision = 'dismissed' then
      return jsonb_build_object('etat', 'ecartee', 'message', r.reason);
    end if;
  end if;

  v := private.tenter_vente(v_moi, p_cle, p_currency, p_items, p_expected_total, p_customer_id, p_sold_at);
  if v ->> 'etat' = 'enregistree' then
    if r.id is not null and r.resolved_at is null then
      update public.refused_sales set resolved_at = now(), resolved_by = v_moi, decision = 'recorded' where id = p_cle;
    end if;
  elsif v ->> 'code' = 'cle_reutilisee' then
    perform private.refuser('cle_reutilisee', v ->> 'message');
  elsif r.id is null then
    insert into public.refused_sales (id, user_id, currency, expected_total, items, customer_id, sold_at, code, message)
    values (p_cle, v_moi, p_currency, p_expected_total, p_items,
      (select id from public.customers where id = p_customer_id), p_sold_at, v ->> 'code', v ->> 'message') on conflict (id) do nothing;
    if found then
      perform private.auditer(v_moi, 'vente.refus', 'refused_sales', p_cle, jsonb_build_object('devise', p_currency,
        'total', p_expected_total::numeric(18, 2)::text, 'vendue_le', p_sold_at, 'code', v ->> 'code', 'message', v ->> 'message'));
    end if;
  else
    update public.refused_sales set code = v ->> 'code', message = v ->> 'message' where id = p_cle;
  end if;
  return v;
end $$;

-- Un responsable enregistre la vente, une fois la cause corrigée, ou l'écarte avec un motif.
create function public.resoudre_vente_refusee(p_cle uuid, p_id uuid, p_decision text, p_reason text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_moi uuid := private.exiger_role('super_admin', 'admin'); v_deja jsonb; v_motif text; r public.refused_sales; v jsonb;
begin
  v_deja := private.idem_debut(p_cle, v_moi, 'refus_vente', jsonb_build_array(p_id, p_decision, p_reason));
  if v_deja is not null then return v_deja; end if;
  if p_decision is null or p_decision not in ('recorded', 'dismissed') then
    perform private.refuser('decision_invalide', 'Décision invalide.');
  end if;
  select * into r from public.refused_sales where id = p_id for update;
  if r.id is null or r.resolved_at is not null then
    perform private.refuser('deja_resolu', 'Vente introuvable ou déjà résolue.');
  end if;
  if p_decision = 'dismissed' then
    v_motif := private.motif(p_reason);
    v := jsonb_build_object('etat', 'ecartee');
  else
    v_motif := nullif(btrim(p_reason), '');
    v := private.tenter_vente(r.user_id, r.id, r.currency, r.items, r.expected_total, r.customer_id, r.sold_at);
    if v ->> 'etat' <> 'enregistree' then
      perform private.refuser(v ->> 'code', v ->> 'message');
    end if;
  end if;
  update public.refused_sales set resolved_at = now(), resolved_by = v_moi, decision = p_decision, reason = v_motif where id = r.id;
  perform private.auditer(v_moi, case p_decision when 'recorded' then 'vente.refus_enregistre' else 'vente.refus_ecarte' end, 'refused_sales', r.id,
    jsonb_build_object('devise', r.currency, 'total', r.expected_total::numeric(18, 2)::text, 'vendue_le', r.sold_at, 'reference', v ->> 'reference', 'motif', v_motif));
  return private.idem_fin(p_cle, v);
end $$;

-- Une caisse ne se clôture pas tant qu'une vente refusée de sa journée attend une décision.
create function private.exiger_ventes_resolues() returns trigger
language plpgsql set search_path = '' as $$
begin
  if exists (select from public.refused_sales r join public.cash_sessions s on s.id = new.session_id
      where r.resolved_at is null and r.user_id = s.user_id and r.currency = s.currency and private.jour(r.sold_at) = s.business_date) then
    perform private.refuser('ventes_a_resoudre', 'Des ventes hors connexion refusées attendent une décision : traitez-les dans la page Ventes, puis validez la clôture.');
  end if;
  return new;
end $$;
create trigger ventes_resolues before insert on public.cash_closings for each row execute function private.exiger_ventes_resolues();

-- Ajoute l'heure du serveur : l'application s'en sert pour corriger une horloge d'appareil déréglée.
create or replace function public.ma_session() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', p.id, 'nom', p.full_name, 'role', p.role, 'role_libelle', r.label, 'actif', p.active,
    'mot_de_passe_provisoire', p.must_change_password,
    'permissions', (select coalesce(jsonb_agg(permission), '[]') from public.role_permissions where role = p.role and granted),
    'heure', now())
  from public.profiles p join public.roles r on r.code = p.role where p.id = auth.uid()
$$;

revoke execute on all functions in schema private from public, anon, service_role;
revoke execute on function private.vendre, private.tenter_vente, private.exiger_ventes_resolues from authenticated;
revoke execute on function public.synchroniser_vente, public.resoudre_vente_refusee from public, anon, service_role;
grant execute on function public.synchroniser_vente, public.resoudre_vente_refusee to authenticated;
