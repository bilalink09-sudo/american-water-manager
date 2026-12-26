-- Informations de session et tableau de bord.

-- Compte de l'appelant, même désactivé, pour que l'écran puisse l'expliquer.
-- NULL si le compte de connexion n'a pas de profil.
create function public.ma_session() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', p.id, 'nom', p.full_name, 'role', p.role, 'role_libelle', r.label, 'actif', p.active,
    'permissions', (select coalesce(jsonb_agg(permission), '[]') from public.role_permissions where role = p.role and granted))
  from public.profiles p join public.roles r on r.code = p.role where p.id = auth.uid()
$$;

-- Appelée par l'application après une connexion réussie. Trace de confort :
-- le journal d'authentification de Supabase reste la référence.
create function public.signaler_connexion() returns void
language plpgsql security definer set search_path = '' as $$
declare v_moi uuid := private.exiger_role('super_admin', 'admin', 'seller');
begin
  perform private.auditer(v_moi, 'connexion', 'profiles', v_moi);
end $$;

-- SECURITY INVOKER : la RLS filtre chaque lecture, un vendeur n'obtient donc
-- que ses propres chiffres. Les montants sont en texte et jamais mélangés entre devises.
create function public.tableau_de_bord() returns jsonb
language plpgsql stable security invoker set search_path = '' as $$
declare
  v_jour date := (now() at time zone 'Africa/Kinshasa')::date;
  v_debut timestamptz := v_jour::timestamp at time zone 'Africa/Kinshasa';
  v_fin timestamptz := (v_jour + 1)::timestamp at time zone 'Africa/Kinshasa';
  v_responsable boolean := private.mon_role() in ('super_admin', 'admin');
begin
  if v_responsable is null then
    raise exception using errcode = '42501', message = 'Vous n''avez pas le droit d''effectuer cette opération.', detail = 'acces_refuse';
  end if;
  return jsonb_build_object(
    'jour', v_jour,
    'stock', (select coalesce(jsonb_agg(jsonb_build_object('produit', p.name, 'bouteilles', b.bottles) order by p.name), '[]')
      from public.stock_balances b join public.products p on p.id = b.product_id where p.active),
    'ventes', (select coalesce(jsonb_object_agg(currency, jsonb_build_object('nombre', n, 'montant', m::text)), '{}')
      from (select currency, count(*) n, sum(total) m from public.sales
        where sold_at >= v_debut and sold_at < v_fin and cancelled_at is null group by 1) x),
    'encaissements', (select coalesce(jsonb_object_agg(currency, jsonb_build_object('nombre', n, 'montant', m::text)), '{}')
      from (select currency, count(*) n, sum(amount) m from public.payments
        where paid_at >= v_debut and paid_at < v_fin and cancelled_at is null group by 1) x),
    'credits', (select coalesce(jsonb_object_agg(currency, jsonb_build_object('nombre', n, 'montant', m::text)), '{}')
      from (select currency, count(*) n, sum(remaining) m from public.credits where remaining > 0 group by 1) x),
    'depenses', case when v_responsable then (select coalesce(jsonb_object_agg(currency, jsonb_build_object('nombre', n, 'montant', m::text)), '{}')
      from (select currency, count(*) n, sum(amount) m from public.expenses
        where expense_date = v_jour and cancelled_at is null group by 1) x) end,
    'caisses', (select coalesce(jsonb_agg(jsonb_build_object('titulaire', u.full_name, 'devise', a.currency, 'solde', a.balance::text,
        'etat', s.status, 'journee', s.business_date, 'en_retard', s.business_date < v_jour)
        order by a.user_id is not null, u.full_name, a.currency), '[]')
      from public.cash_accounts a
      left join public.profiles u on u.id = a.user_id
      left join public.cash_sessions s on s.account_id = a.id and s.status <> 'closed'),
    'operations', (select coalesce(jsonb_agg(to_jsonb(o) order by o.date desc), '[]') from (
      select * from (
        select x.created_at as date, 'vente' as type, x.reference, u.full_name as auteur, x.currency as devise, x.total::text as montant, x.cancelled_at is not null as annulee
          from public.sales x left join public.profiles u on u.id = x.sold_by
        union all
        select x.paid_at, 'remboursement', x.reference, u.full_name, x.currency, x.amount::text, x.cancelled_at is not null
          from public.payments x left join public.profiles u on u.id = x.received_by where x.kind = 'repayment'
        union all
        select x.created_at, 'approvisionnement', x.reference, u.full_name, x.currency, x.total_cost::text, x.cancelled_at is not null
          from public.purchases x left join public.profiles u on u.id = x.created_by
        union all
        select x.created_at, 'depense', x.reference, u.full_name, x.currency, x.amount::text, x.cancelled_at is not null
          from public.expenses x left join public.profiles u on u.id = x.created_by
      ) toutes order by date desc limit 10) o));
end $$;

revoke execute on function public.ma_session, public.signaler_connexion, public.tableau_de_bord from public, anon, service_role;
grant execute on function public.ma_session, public.signaler_connexion, public.tableau_de_bord to authenticated;
