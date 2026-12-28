-- Contrôle de la caisse principale, résumé d'une session, total des dépenses.

-- Comptage de la caisse principale. L'écart est constaté et expliqué ; le solde n'est pas modifié.
create table public.cash_controls (
  id                 uuid primary key default gen_random_uuid(),
  account_id         uuid not null references public.cash_accounts (id),
  currency           text not null check (currency in ('CDF', 'USD')),
  theoretical_amount numeric(18, 2) not null,
  counted_amount     numeric(18, 2) not null check (counted_amount >= 0),
  gap                numeric(18, 2) not null generated always as (counted_amount - theoretical_amount) stored,
  notes              text,
  created_by         uuid not null references public.profiles (id),
  created_at         timestamptz not null default now(),
  check (counted_amount = theoretical_amount or notes is not null)
);
create index on public.cash_controls (created_at desc);
select private.poser_protection('public.cash_controls');

alter table public.cash_controls enable row level security;
revoke all on public.cash_controls from public, anon, authenticated, service_role;
grant select on public.cash_controls to authenticated;
create policy lecture on public.cash_controls for select to authenticated
  using ((select private.mon_role()) in ('super_admin', 'admin'));

create function public.controler_caisse_principale(p_cle uuid, p_currency text, p_expected_theoretical numeric, p_counted numeric,
  p_notes text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_moi uuid := private.exiger_role('super_admin', 'admin');
  v_deja jsonb; v public.cash_accounts; v_notes text := nullif(btrim(p_notes), ''); v_id uuid; v_ecart numeric(18, 2);
begin
  v_deja := private.idem_debut(p_cle, v_moi, 'controle_caisse', jsonb_build_array(p_currency, p_expected_theoretical, p_counted, p_notes));
  if v_deja is not null then return v_deja; end if;
  perform private.exiger_montant(p_counted, p_currency, false);
  select * into v from public.cash_accounts where id = private.caisse_principale(p_currency) for update;
  -- L'écart porte sur le solde que le responsable avait sous les yeux en comptant.
  if p_expected_theoretical is distinct from v.balance then
    perform private.refuser('solde_different', 'Le solde a changé pendant le comptage. Rechargez la page et recomptez.');
  end if;
  v_ecart := p_counted - v.balance;
  if v_ecart <> 0 and v_notes is null then
    perform private.refuser('ecart_a_justifier', 'Expliquez l''écart avant d''enregistrer le contrôle.');
  end if;
  insert into public.cash_controls (account_id, currency, theoretical_amount, counted_amount, notes, created_by)
  values (v.id, v.currency, v.balance, p_counted, v_notes, v_moi) returning id into v_id;
  perform private.auditer(v_moi, 'caisse.controle', 'cash_controls', v_id, jsonb_build_object('devise', v.currency,
    'theorique', v.balance::text, 'compte', p_counted::text, 'ecart', v_ecart::text));
  return private.idem_fin(p_cle, jsonb_build_object('id', v_id, 'ecart', v_ecart::text));
end $$;

-- SECURITY INVOKER : la RLS limite un vendeur à ses propres sessions.
-- Solde d'ouverture + total des mouvements = solde de la caisse.
create function public.resumer_session(p_session_id uuid) returns jsonb
language plpgsql stable security invoker set search_path = '' as $$
begin
  if private.mon_role() is null then
    raise exception using errcode = '42501', message = 'Vous n''avez pas le droit d''effectuer cette opération.', detail = 'acces_refuse';
  end if;
  return (select jsonb_build_object('devise', s.currency, 'ouverture', s.opening_balance::text,
      'solde', (s.opening_balance + coalesce((select sum(m.amount) from public.cash_movements m where m.session_id = s.id), 0))::text,
      'mouvements', (select coalesce(jsonb_agg(jsonb_build_object('type', x.type, 'nombre', x.n, 'montant', x.total::text) order by x.premier), '[]')
        from (select m.type, count(*) as n, sum(m.amount) as total, min(m.id) as premier
          from public.cash_movements m where m.session_id = s.id group by m.type) x))
    from public.cash_sessions s where s.id = p_session_id);
end $$;

-- Dépenses non annulées, par devise et par catégorie. Les devises ne sont jamais additionnées.
create function public.resumer_depenses(p_du date default null, p_au date default null, p_currency text default null,
  p_category_id uuid default null) returns jsonb
language plpgsql stable security invoker set search_path = '' as $$
begin
  if private.mon_role() is null or private.mon_role() not in ('super_admin', 'admin') then
    raise exception using errcode = '42501', message = 'Vous n''avez pas le droit d''effectuer cette opération.', detail = 'acces_refuse';
  end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('devise', x.currency, 'categorie', x.name, 'nombre', x.n, 'montant', x.total::text)
      order by x.currency, x.total desc, x.name), '[]')
    from (select e.currency, c.name, count(*) as n, sum(e.amount) as total
      from public.expenses e join public.expense_categories c on c.id = e.category_id
      where e.cancelled_at is null and (p_du is null or e.expense_date >= p_du) and (p_au is null or e.expense_date <= p_au)
        and (p_currency is null or e.currency = p_currency) and (p_category_id is null or e.category_id = p_category_id)
      group by e.currency, c.id, c.name) x);
end $$;

revoke execute on function public.controler_caisse_principale, public.resumer_session, public.resumer_depenses from public, anon, service_role;
grant execute on function public.controler_caisse_principale, public.resumer_session, public.resumer_depenses to authenticated;
