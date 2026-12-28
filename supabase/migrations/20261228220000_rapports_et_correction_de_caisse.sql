-- Rapport d'activité, et correction du solde de la caisse principale après un contrôle (décision Q12).

create table public.cash_corrections (
  control_id uuid primary key references public.cash_controls (id), -- un écart ne se corrige qu'une fois
  currency   text not null check (currency in ('CDF', 'USD')),
  amount     numeric(18, 2) not null check (amount <> 0),
  reason     text not null,
  created_by uuid not null references public.profiles (id),
  created_at timestamptz not null default now()
);
select private.poser_protection('public.cash_corrections');
alter table public.cash_corrections enable row level security;
revoke all on public.cash_corrections from public, anon, authenticated, service_role;
grant select on public.cash_corrections to authenticated;
create policy lecture on public.cash_corrections for select to authenticated
  using ((select private.mon_role()) in ('super_admin', 'admin'));

-- Ajoute le type « correction » ; les types existants restent admis.
alter table public.cash_movements drop constraint cash_movements_type_check, add constraint cash_movements_type_check check (type in (
  'sale', 'sale_cancel', 'repayment', 'repayment_cancel', 'expense', 'expense_cancel',
  'purchase', 'purchase_cancel', 'transfer', 'exchange', 'deposit', 'withdrawal',
  'closing_gap', 'closing_transfer', 'reopening', 'correction'));

-- Applique l'écart du dernier contrôle. Un contrôle plus ancien est refusé :
-- le suivant a déjà constaté le même écart, qui serait alors corrigé deux fois.
create function public.corriger_caisse_principale(p_cle uuid, p_control_id uuid, p_reason text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_moi uuid := private.exiger_role('super_admin'); v_deja jsonb; v_motif text; c public.cash_controls; v_solde numeric;
begin
  v_deja := private.idem_debut(p_cle, v_moi, 'correction_caisse', jsonb_build_array(p_control_id, p_reason));
  if v_deja is not null then return v_deja; end if;
  v_motif := private.motif(p_reason);
  -- Le verrou de la caisse empêche un contrôle ou une autre correction de s'intercaler.
  perform from public.cash_accounts where id = (select account_id from public.cash_controls where id = p_control_id) for update;
  select * into c from public.cash_controls where id = p_control_id;
  if c.id is null then
    perform private.refuser('controle_introuvable', 'Contrôle introuvable.');
  end if;
  if exists (select from public.cash_corrections where control_id = c.id) then
    perform private.refuser('deja_corrige', 'Cet écart est déjà corrigé.');
  end if;
  if c.gap = 0 then
    perform private.refuser('aucun_ecart', 'Ce contrôle ne présente aucun écart.');
  end if;
  if exists (select from public.cash_controls where account_id = c.account_id and created_at > c.created_at) then
    perform private.refuser('controle_depasse', 'Un contrôle plus récent existe : corrigez celui-ci.');
  end if;
  insert into public.cash_corrections (control_id, currency, amount, reason, created_by) values (c.id, c.currency, c.gap, v_motif, v_moi);
  perform private.mouvement_caisse(c.account_id, c.currency, c.gap, 'correction', v_moi, '{}', v_motif);
  select balance into v_solde from public.cash_accounts where id = c.account_id;
  perform private.auditer(v_moi, 'caisse.correction', 'cash_controls', c.id,
    jsonb_build_object('devise', c.currency, 'montant', c.gap::text, 'solde', v_solde::text, 'motif', v_motif));
  return private.idem_fin(p_cle, jsonb_build_object('devise', c.currency, 'montant', c.gap::text, 'solde', v_solde::text));
end $$;

create index on public.audit_logs (user_id, id desc);

-- Rapport d'une période (journées de Kinshasa, bornes comprises).
-- Chiffre d'affaires, encaissements et créances sont distincts, et chaque devise reste séparée.
-- Une vente ou un paiement annulé disparaît de sa date d'origine. Aucun bénéfice n'est calculé.
create function public.rapport_activite(p_du date, p_au date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_moi uuid := private.exiger_role('super_admin', 'admin');
  v_debut timestamptz := p_du::timestamp at time zone 'Africa/Kinshasa';
  v_fin timestamptz := (p_au + 1)::timestamp at time zone 'Africa/Kinshasa';
  v_jour date := private.jour(now());
  v_pas text;
begin
  if p_du is null or p_au is null or p_du > p_au or not isfinite(p_du) or not isfinite(p_au) then
    perform private.refuser('periode_invalide', 'Indiquez une période valide.');
  end if;
  v_pas := case when p_au - p_du > 62 then 'month' else 'day' end;
  return jsonb_build_object(
    'pas', case v_pas when 'month' then 'mois' else 'jour' end,
    'ventes', (select coalesce(jsonb_agg(to_jsonb(x) order by x.devise), '[]') from (
      select currency as devise, count(*) as nombre, sum(total)::text as montant, sum(paid_at_sale)::text as paye,
        sum(total - paid_at_sale)::text as a_credit, round(avg(total), case currency when 'CDF' then 0 else 2 end)::text as moyenne
      from public.sales where sold_at >= v_debut and sold_at < v_fin and cancelled_at is null group by currency) x),
    'annulees', (select coalesce(jsonb_agg(to_jsonb(x) order by x.devise), '[]') from (
      select currency as devise, count(*) as nombre, sum(total)::text as montant
      from public.sales where sold_at >= v_debut and sold_at < v_fin and cancelled_at is not null group by currency) x),
    'evolution', (select coalesce(jsonb_agg(to_jsonb(x) order by x.debut, x.devise), '[]') from (
      select date_trunc(v_pas, o.jour)::date as debut, o.devise, sum(o.n) as ventes, sum(o.ca)::text as montant, sum(o.enc)::text as encaisse
      from (
        select private.jour(sold_at)::timestamp as jour, currency as devise, 1 as n, total as ca, 0::numeric(18, 2) as enc
          from public.sales where sold_at >= v_debut and sold_at < v_fin and cancelled_at is null
        union all
        select private.jour(paid_at)::timestamp, currency, 0, 0, amount
          from public.payments where paid_at >= v_debut and paid_at < v_fin and cancelled_at is null) o
      group by 1, 2) x),
    'par_produit', (select coalesce(jsonb_agg(to_jsonb(x) order by x.bouteilles desc, x.produit, x.devise), '[]') from (
      select p.name as produit, s.currency as devise, coalesce(sum(i.quantity) filter (where i.unit = 'pack'), 0) as paquets,
        coalesce(sum(i.quantity) filter (where i.unit = 'bottle'), 0) as unites, sum(i.bottles) as bouteilles, sum(i.line_total)::text as montant
      from public.sale_items i join public.sales s on s.id = i.sale_id join public.products p on p.id = i.product_id
      where s.sold_at >= v_debut and s.sold_at < v_fin and s.cancelled_at is null group by p.id, p.name, s.currency) x),
    'par_vendeur', (select coalesce(jsonb_agg(to_jsonb(x) order by x.vendeur, x.devise), '[]') from (
      select u.full_name as vendeur, s.currency as devise, count(*) as nombre, sum(s.total)::text as montant, sum(s.total - s.paid_at_sale)::text as a_credit
      from public.sales s join public.profiles u on u.id = s.sold_by
      where s.sold_at >= v_debut and s.sold_at < v_fin and s.cancelled_at is null group by u.id, u.full_name, s.currency) x),
    'encaissements', (select coalesce(jsonb_agg(to_jsonb(x) order by x.devise), '[]') from (
      select currency as devise, count(*) as nombre, sum(amount)::text as montant,
        coalesce(sum(amount) filter (where kind = 'sale'), 0)::numeric(18, 2)::text as a_la_vente,
        coalesce(sum(amount) filter (where kind = 'repayment'), 0)::numeric(18, 2)::text as remboursements
      from public.payments where paid_at >= v_debut and paid_at < v_fin and cancelled_at is null group by currency) x),
    'remboursements', (select coalesce(jsonb_agg(to_jsonb(x) order by lower(x.client), x.devise), '[]') from (
      select c.id, c.name as client, p.currency as devise, count(*) as nombre, sum(p.amount)::text as montant
      from public.payments p join public.credits k on k.id = p.credit_id join public.customers c on c.id = k.customer_id
      where p.paid_at >= v_debut and p.paid_at < v_fin and p.cancelled_at is null group by c.id, c.name, p.currency) x),
    -- Situation à ce jour, quelle que soit la période.
    'creances', (select coalesce(jsonb_agg(to_jsonb(x) order by x.devise), '[]') from (
      select currency as devise, count(*) as nombre, count(distinct customer_id) as clients, sum(remaining)::text as reste,
        coalesce(sum(remaining) filter (where due_date < v_jour), 0)::numeric(18, 2)::text as en_retard
      from public.credits where remaining > 0 group by currency) x),
    'depenses', (select coalesce(jsonb_agg(to_jsonb(x) order by x.devise, x.categorie), '[]') from (
      select e.currency as devise, c.name as categorie, count(*) as nombre, sum(e.amount)::text as montant
      from public.expenses e join public.expense_categories c on c.id = e.category_id
      where e.expense_date between p_du and p_au and e.cancelled_at is null group by c.id, c.name, e.currency) x),
    'approvisionnements', (select coalesce(jsonb_agg(to_jsonb(x) order by x.produit), '[]') from (
      select p.name as produit, count(*) as nombre, sum(i.packs) as paquets, sum(i.bottles) as bouteilles
      from public.purchase_items i join public.purchases a on a.id = i.purchase_id join public.products p on p.id = i.product_id
      where a.received_at >= v_debut and a.received_at < v_fin and a.cancelled_at is null group by p.id, p.name) x),
    'couts', (select coalesce(jsonb_agg(to_jsonb(x) order by x.devise), '[]') from (
      select currency as devise, count(*) as nombre, sum(total_cost)::text as montant from public.purchases
      where received_at >= v_debut and received_at < v_fin and cancelled_at is null and currency is not null group by currency) x),
    'sans_cout', (select count(*) from public.purchases
      where received_at >= v_debut and received_at < v_fin and cancelled_at is null and currency is null),
    'stock', (select coalesce(jsonb_agg(to_jsonb(x) order by x.produit), '[]') from (
      select p.name as produit, p.bottles_per_pack as par_paquet,
        coalesce(sum(m.delta) filter (where m.created_at < v_debut), 0) as debut,
        coalesce(sum(m.delta) filter (where m.created_at >= v_debut and m.type in ('purchase', 'purchase_cancel')), 0) as recu,
        coalesce(sum(m.delta) filter (where m.created_at >= v_debut and m.type in ('sale', 'sale_cancel')), 0) as vendu,
        coalesce(sum(m.delta) filter (where m.created_at >= v_debut and m.type in ('breakage', 'loss')), 0) as perdu,
        coalesce(sum(m.delta) filter (where m.created_at >= v_debut and m.type = 'inventory'), 0) as inventaire,
        coalesce(sum(m.delta), 0) as fin
      from public.products p left join public.stock_movements m on m.product_id = p.id and m.created_at < v_fin
      group by p.id, p.name, p.bottles_per_pack) x),
    'clotures', (select coalesce(jsonb_agg(to_jsonb(x) order by x.devise), '[]') from (
      select currency as devise, count(*) as nombre, sum(theoretical_amount)::text as theorique, sum(counted_amount)::text as compte,
        coalesce(sum(gap) filter (where gap < 0), 0)::numeric(18, 2)::text as manquants,
        coalesce(sum(gap) filter (where gap > 0), 0)::numeric(18, 2)::text as excedents, sum(transferred_amount)::text as verse
      from public.cash_closings where validated_at >= v_debut and validated_at < v_fin and reopened_at is null group by currency) x));
end $$;

revoke execute on function public.corriger_caisse_principale, public.rapport_activite from public, anon, service_role;
grant execute on function public.corriger_caisse_principale, public.rapport_activite to authenticated;
