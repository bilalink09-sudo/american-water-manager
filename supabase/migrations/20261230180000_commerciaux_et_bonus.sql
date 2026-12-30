-- Commerciaux de terrain et bonus (décision Q14) : une bouteille gagnée par paquet
-- payé, cumulée, remise à la demande. Un bonus sort du stock sans argent.

alter table public.customers add column commercial boolean not null default false;

-- Règle figée sur chaque vente : la changer ou retirer le statut ne modifie pas le passé.
alter table public.sales add column bonus_per_pack smallint not null default 0 check (bonus_per_pack >= 0);

create function private.figer_bonus() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.bonus_per_pack := case when exists (select from public.customers where id = new.customer_id and commercial) then 1 else 0 end;
  return new;
end $$;
create trigger bonus before insert on public.sales for each row execute function private.figer_bonus();

create table public.bonus_deliveries (
  id            uuid primary key default gen_random_uuid(),
  reference     text not null unique,
  customer_id   uuid not null references public.customers (id),
  product_id    uuid not null references public.products (id),
  bottles       integer not null check (bottles > 0),
  delivered_by  uuid not null references public.profiles (id),
  delivered_at  timestamptz not null default now(),
  cancelled_at  timestamptz,
  cancelled_by  uuid references public.profiles (id),
  cancel_reason text,
  check ((cancelled_at is null) = (cancelled_by is null) and (cancelled_at is null) = (cancel_reason is null))
);
create index on public.bonus_deliveries (customer_id);
create index on public.bonus_deliveries (delivered_at desc);
select private.poser_protection('public.bonus_deliveries', 'cancelled_at', 'cancelled_by', 'cancel_reason');
alter table public.bonus_deliveries enable row level security;
revoke all on public.bonus_deliveries from public, anon, authenticated, service_role;
grant select on public.bonus_deliveries to authenticated;
create policy lecture on public.bonus_deliveries for select to authenticated
  using ((select private.mon_role()) in ('super_admin', 'admin')
    or ((select private.mon_role()) = 'seller' and delivered_by = (select auth.uid())));

-- Ajoute les mouvements de bonus ; les types existants restent admis.
alter table public.stock_movements
  add column bonus_id uuid references public.bonus_deliveries (id),
  drop constraint stock_movements_type_check,
  add constraint stock_movements_type_check check (type in (
    'purchase', 'purchase_cancel', 'sale', 'sale_cancel', 'breakage', 'loss', 'inventory', 'bonus', 'bonus_cancel')),
  add constraint stock_movements_bonus_check check ((type in ('bonus', 'bonus_cancel')) = (bonus_id is not null));
create index on public.stock_movements (bonus_id);

-- Même corps, avec le rattachement à un bonus.
drop function private.mouvement_stock(uuid, integer, text, uuid, uuid, uuid, text);
create function private.mouvement_stock(p_product uuid, p_delta integer, p_type text, p_user uuid,
  p_sale uuid default null, p_purchase uuid default null, p_reason text default null, p_bonus uuid default null) returns void
language plpgsql set search_path = '' as $$
declare v_solde integer;
begin
  -- « for update » sérialise les ventes simultanées du même produit.
  select bottles into v_solde from public.stock_balances where product_id = p_product for update;
  if v_solde is null then
    perform private.refuser('produit_introuvable', 'Produit introuvable.');
  end if;
  if v_solde::bigint + p_delta < 0 then
    perform private.refuser('stock_insuffisant', format('Stock insuffisant : %s bouteille(s) disponible(s).', v_solde));
  end if;
  update public.stock_balances set bottles = bottles + p_delta where product_id = p_product;
  insert into public.stock_movements (product_id, type, delta, balance_after, sale_id, purchase_id, bonus_id, reason, created_by)
  values (p_product, p_type, p_delta, v_solde + p_delta, p_sale, p_purchase, p_bonus, p_reason, p_user);
end $$;

-- Bouteilles gagnées, en attente de paiement et déjà remises, depuis toujours.
-- Paiement partiel : seuls les paquets entiers couverts par l'argent reçu comptent.
create function private.bonus_par_commercial(p_customer uuid default null)
returns table (customer_id uuid, product_id uuid, gagnees bigint, en_attente bigint, remises bigint)
language sql stable set search_path = '' as $$
  select x.customer_id, x.product_id, sum(x.g)::bigint, sum(x.a)::bigint, sum(x.r)::bigint from (
    select s.customer_id, i.product_id, p.payes * s.bonus_per_pack as g, (i.quantity - p.payes) * s.bonus_per_pack as a, 0 as r
    from public.sales s
    join public.sale_items i on i.sale_id = s.id and i.unit = 'pack'
    left join public.credits c on c.sale_id = s.id
    cross join lateral (select div(i.quantity * (s.total - coalesce(c.remaining, 0)), s.total) as payes) p
    where s.bonus_per_pack > 0 and s.cancelled_at is null and (p_customer is null or s.customer_id = p_customer)
    union all
    select d.customer_id, d.product_id, 0, 0, d.bottles from public.bonus_deliveries d
    where d.cancelled_at is null and (p_customer is null or d.customer_id = p_customer)) x
  group by 1, 2
$$;

create function public.definir_commercial(p_customer_id uuid, p_commercial boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare v_moi uuid := private.exiger_role('super_admin', 'admin');
begin
  if p_commercial is null or not exists (select from public.customers where id = p_customer_id) then
    perform private.refuser('client_introuvable', 'Client introuvable.');
  end if;
  update public.customers set commercial = p_commercial where id = p_customer_id and commercial <> p_commercial;
  if found then
    perform private.auditer(v_moi, 'client.commercial', 'customers', p_customer_id, jsonb_build_object('commercial', p_commercial));
  end if;
end $$;

create function public.remettre_bonus(p_cle uuid, p_customer_id uuid, p_product_id uuid, p_bottles integer) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_moi uuid := private.exiger_role('super_admin', 'admin', 'seller'); v_deja jsonb; v_dispo bigint; v_id uuid; v_ref text;
begin
  v_deja := private.idem_debut(p_cle, v_moi, 'bonus', jsonb_build_array(p_customer_id, p_product_id, p_bottles));
  if v_deja is not null then return v_deja; end if;
  if p_bottles is null or p_bottles <= 0 then
    perform private.refuser('quantite_invalide', 'Indiquez le nombre de bouteilles remises.');
  end if;
  -- Une seule remise à la fois par commercial, sans bloquer ses ventes.
  perform from public.customers where id = p_customer_id for no key update;
  select gagnees - remises into v_dispo from private.bonus_par_commercial(p_customer_id) where product_id = p_product_id;
  if p_bottles > coalesce(v_dispo, 0) then
    perform private.refuser('bonus_insuffisant', format('Bonus disponible : %s bouteille(s).', greatest(coalesce(v_dispo, 0), 0)));
  end if;
  v_ref := private.reference('B');
  insert into public.bonus_deliveries (reference, customer_id, product_id, bottles, delivered_by)
  values (v_ref, p_customer_id, p_product_id, p_bottles, v_moi) returning id into v_id;
  perform private.mouvement_stock(p_product_id, -p_bottles, 'bonus', v_moi, p_bonus => v_id);
  perform private.auditer(v_moi, 'bonus.remise', 'bonus_deliveries', v_id,
    jsonb_build_object('reference', v_ref, 'commercial', p_customer_id, 'bouteilles', p_bottles));
  return private.idem_fin(p_cle, jsonb_build_object('id', v_id, 'reference', v_ref, 'bouteilles', p_bottles, 'reste', v_dispo - p_bottles));
end $$;

create function public.annuler_bonus(p_cle uuid, p_bonus_id uuid, p_reason text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_moi uuid := private.exiger_role('super_admin', 'admin'); v_deja jsonb; v_motif text; d public.bonus_deliveries;
begin
  v_deja := private.idem_debut(p_cle, v_moi, 'annulation_bonus', jsonb_build_array(p_bonus_id, p_reason));
  if v_deja is not null then return v_deja; end if;
  v_motif := private.motif(p_reason);
  select * into d from public.bonus_deliveries where id = p_bonus_id for update;
  if d.id is null or d.cancelled_at is not null then
    perform private.refuser('deja_annule', 'Bonus introuvable ou déjà annulé.');
  end if;
  update public.bonus_deliveries set cancelled_at = now(), cancelled_by = v_moi, cancel_reason = v_motif where id = d.id;
  perform private.mouvement_stock(d.product_id, d.bottles, 'bonus_cancel', v_moi, p_reason => v_motif, p_bonus => d.id);
  perform private.auditer(v_moi, 'bonus.annulation', 'bonus_deliveries', d.id,
    jsonb_build_object('reference', d.reference, 'bouteilles', d.bottles, 'motif', v_motif));
  return private.idem_fin(p_cle, jsonb_build_object('id', d.id));
end $$;

-- « paquets » et « remises » portent sur la période ; « disponible » et « en_attente » sont à ce jour.
-- « disponible » devient négatif si une vente est annulée après la remise de son bonus.
create function public.lister_commerciaux(p_du date, p_au date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_moi uuid := private.exiger_role('super_admin', 'admin', 'seller');
  v_debut timestamptz := p_du::timestamp at time zone 'Africa/Kinshasa';
  v_fin timestamptz := (p_au + 1)::timestamp at time zone 'Africa/Kinshasa';
begin
  if p_du is null or p_au is null or p_du > p_au or not isfinite(p_du) or not isfinite(p_au) then
    perform private.refuser('periode_invalide', 'Indiquez une période valide.');
  end if;
  return (select coalesce(jsonb_agg(to_jsonb(l) order by lower(l.nom), l.id, l.produit), '[]') from (
    select c.id, c.name as nom, c.commercial and c.active as actif, p.id as produit_id, p.name as produit, p.bottles_per_pack as par_paquet,
      coalesce(v.paquets, 0) as paquets, coalesce(r.remises, 0) as remises,
      coalesce(b.gagnees - b.remises, 0) as disponible, coalesce(b.en_attente, 0) as en_attente
    from public.customers c cross join public.products p
    left join private.bonus_par_commercial() b on b.customer_id = c.id and b.product_id = p.id
    left join (select s.customer_id, i.product_id, sum(i.quantity) as paquets from public.sales s join public.sale_items i on i.sale_id = s.id
      where s.bonus_per_pack > 0 and i.unit = 'pack' and s.cancelled_at is null and s.sold_at >= v_debut and s.sold_at < v_fin group by 1, 2) v
      on v.customer_id = c.id and v.product_id = p.id
    left join (select d.customer_id, d.product_id, sum(d.bottles) as remises from public.bonus_deliveries d
      where d.cancelled_at is null and d.delivered_at >= v_debut and d.delivered_at < v_fin group by 1, 2) r
      on r.customer_id = c.id and r.product_id = p.id
    where b.customer_id is not null or (c.commercial and p.active)) l);
end $$;

-- Mêmes contrôles, plus celui des bonus.
create or replace function private.anomalies() returns table (controle text, objet uuid, attendu numeric, constate numeric)
language sql stable set search_path = '' as $$
  select 'stock', b.product_id, coalesce(sum(m.delta), 0), b.bottles
    from public.stock_balances b left join public.stock_movements m using (product_id)
    group by 2, 4 having coalesce(sum(m.delta), 0) <> b.bottles
  union all
  select 'caisse', a.id, coalesce(sum(m.amount), 0), a.balance
    from public.cash_accounts a left join public.cash_movements m on m.account_id = a.id
    group by 2, 4 having coalesce(sum(m.amount), 0) <> a.balance
  union all
  select 'credit', c.id, coalesce(sum(p.amount), 0), c.repaid_amount
    from public.credits c left join public.payments p on p.credit_id = c.id and p.cancelled_at is null
    where not c.cancelled group by 2, 4 having coalesce(sum(p.amount), 0) <> c.repaid_amount
  union all
  select 'vente', s.id, sum(i.line_total), s.total
    from public.sales s join public.sale_items i on i.sale_id = s.id group by 2, 4 having sum(i.line_total) <> s.total
  union all
  select 'dette', s.id, s.total - s.paid_at_sale, coalesce(c.initial_amount, 0)
    from public.sales s left join public.credits c on c.sale_id = s.id where s.total - s.paid_at_sale <> coalesce(c.initial_amount, 0)
  union all
  select 'sortie_stock', s.id, case when s.cancelled_at is null then -i.n else 0 end, coalesce(m.n, 0)
    from public.sales s
    join lateral (select sum(bottles) as n from public.sale_items where sale_id = s.id) i on true
    left join lateral (select sum(delta) as n from public.stock_movements where sale_id = s.id) m on true
    where coalesce(m.n, 0) <> case when s.cancelled_at is null then -i.n else 0 end
  union all
  select 'bonus', d.id, case when d.cancelled_at is null then -d.bottles else 0 end, coalesce(sum(m.delta), 0)
    from public.bonus_deliveries d left join public.stock_movements m on m.bonus_id = d.id
    group by d.id having coalesce(sum(m.delta), 0) <> case when d.cancelled_at is null then -d.bottles else 0 end
$$;

-- Même rapport, avec les bonus dans le stock.
create or replace function public.rapport_activite(p_du date, p_au date) returns jsonb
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
        coalesce(sum(m.delta) filter (where m.created_at >= v_debut and m.type in ('bonus', 'bonus_cancel')), 0) as bonus,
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

revoke execute on all functions in schema private from public, anon, service_role;
revoke execute on function private.figer_bonus, private.mouvement_stock, private.bonus_par_commercial from authenticated;
revoke execute on function public.definir_commercial, public.remettre_bonus, public.annuler_bonus, public.lister_commerciaux from public, anon, service_role;
grant execute on function public.definir_commercial, public.remettre_bonus, public.annuler_bonus, public.lister_commerciaux to authenticated;
