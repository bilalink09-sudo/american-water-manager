-- Tables métier. Montants : numeric(18,2) + devise. Quantités : bouteilles entières.

-- ----------------------------------------------------------- produits, stock

create table public.products (
  id               uuid primary key default gen_random_uuid(),
  name             text not null unique check (length(btrim(name)) >= 2),
  bottles_per_pack integer not null check (bottles_per_pack > 0),
  active           boolean not null default true,
  created_at       timestamptz not null default now()
);

-- Prix en vigueur = dernière ligne applicable. Rien n'est modifié ni supprimé.
create table public.price_history (
  id         bigint generated always as identity primary key,
  product_id uuid not null references public.products (id),
  unit       text not null check (unit in ('pack', 'bottle')),
  currency   text not null check (currency in ('CDF', 'USD')),
  amount     numeric(18, 2) not null check (amount > 0 and private.montant_valide(amount, currency)),
  valid_from timestamptz not null default now(),
  created_by uuid references public.profiles (id)
);
create index on public.price_history (product_id, unit, currency, id desc);

create table public.stock_balances (
  product_id uuid primary key references public.products (id),
  bottles    integer not null default 0 check (bottles >= 0)
);

create table public.suppliers (
  id         uuid primary key,
  name       text not null check (length(btrim(name)) >= 2),
  phone      text,
  notes      text,
  active     boolean not null default true,
  created_by uuid not null references public.profiles (id),
  created_at timestamptz not null default now()
);

create table public.purchases (
  id            uuid primary key default gen_random_uuid(),
  reference     text not null unique,
  supplier_id   uuid references public.suppliers (id),
  received_at   timestamptz not null,
  currency      text check (currency in ('CDF', 'USD')),
  total_cost    numeric(18, 2),
  paid          boolean not null default false,
  notes         text,
  created_by    uuid not null references public.profiles (id),
  created_at    timestamptz not null default now(),
  cancelled_at  timestamptz,
  cancelled_by  uuid references public.profiles (id),
  cancel_reason text,
  check ((currency is null) = (total_cost is null)),
  check (total_cost is null or (total_cost >= 0 and private.montant_valide(total_cost, currency))),
  check (not paid or total_cost > 0)
);
create index on public.purchases (received_at desc);
create index on public.purchases (supplier_id);

create table public.purchase_items (
  id          uuid primary key default gen_random_uuid(),
  purchase_id uuid not null references public.purchases (id),
  product_id  uuid not null references public.products (id),
  packs       integer not null check (packs > 0),
  bottles     integer not null check (bottles > 0),
  unique (purchase_id, product_id)
);

-- --------------------------------------------------------- clients et ventes

create table public.customers (
  id         uuid primary key,
  name       text not null check (length(btrim(name)) >= 2),
  phone      text,
  address    text,
  notes      text,
  active     boolean not null default true,
  created_by uuid not null references public.profiles (id),
  created_at timestamptz not null default now()
);
create index on public.customers (lower(name));

create table public.sales (
  id              uuid primary key default gen_random_uuid(),
  reference       text not null unique,
  kind            text not null check (kind in ('cash', 'credit')),
  customer_id     uuid references public.customers (id),
  currency        text not null check (currency in ('CDF', 'USD')),
  total           numeric(18, 2) not null check (total > 0 and private.montant_valide(total, currency)),
  paid_at_sale    numeric(18, 2) not null check (paid_at_sale between 0 and total and private.montant_valide(paid_at_sale, currency)),
  sold_at         timestamptz not null,
  offline         boolean not null default false,
  sold_by         uuid not null references public.profiles (id),
  created_at      timestamptz not null default now(),
  cancelled_at    timestamptz,
  cancelled_by    uuid references public.profiles (id),
  cancel_reason   text,
  check (kind = 'cash' or customer_id is not null),
  check (kind = 'credit' or paid_at_sale = total),
  check (not offline or kind = 'cash')
);
create index on public.sales (sold_at desc);
create index on public.sales (sold_by, sold_at desc);
create index on public.sales (customer_id);

create table public.sale_items (
  id         uuid primary key default gen_random_uuid(),
  sale_id    uuid not null references public.sales (id),
  product_id uuid not null references public.products (id),
  unit       text not null check (unit in ('pack', 'bottle')),
  quantity   integer not null check (quantity > 0),
  bottles    integer not null check (bottles >= quantity),
  unit_price numeric(18, 2) not null check (unit_price > 0),
  line_total numeric(18, 2) not null generated always as (quantity * unit_price) stored,
  unique (sale_id, product_id, unit)
);

-- Dette née d'une vente. Le reste dû est calculé, jamais saisi.
create table public.credits (
  id             uuid primary key default gen_random_uuid(),
  sale_id        uuid not null unique references public.sales (id),
  customer_id    uuid not null references public.customers (id),
  currency       text not null check (currency in ('CDF', 'USD')),
  initial_amount numeric(18, 2) not null check (initial_amount > 0 and private.montant_valide(initial_amount, currency)),
  repaid_amount  numeric(18, 2) not null default 0 check (private.montant_valide(repaid_amount, currency)),
  cancelled      boolean not null default false,
  remaining      numeric(18, 2) not null generated always as (case when cancelled then 0 else initial_amount - repaid_amount end) stored,
  due_date       date,
  created_at     timestamptz not null default now(),
  check (repaid_amount between 0 and initial_amount)
);
create index on public.credits (customer_id) where not cancelled;

-- Encaissements : 'sale' au moment de la vente, 'repayment' ensuite.
create table public.payments (
  id            uuid primary key default gen_random_uuid(),
  reference     text not null unique,
  kind          text not null check (kind in ('sale', 'repayment')),
  sale_id       uuid not null references public.sales (id),
  credit_id     uuid references public.credits (id),
  currency      text not null check (currency in ('CDF', 'USD')),
  amount        numeric(18, 2) not null check (amount > 0 and private.montant_valide(amount, currency)),
  debt_after    numeric(18, 2),
  received_by   uuid not null references public.profiles (id),
  paid_at       timestamptz not null default now(),
  cancelled_at  timestamptz,
  cancelled_by  uuid references public.profiles (id),
  cancel_reason text,
  check ((kind = 'repayment') = (credit_id is not null))
);
create index on public.payments (sale_id);
create index on public.payments (credit_id);
create index on public.payments (paid_at desc);

-- ------------------------------------------------------------------- caisses

-- Une caisse principale par devise, et une caisse par utilisateur et devise.
create table public.cash_accounts (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid references public.profiles (id),
  currency   text not null check (currency in ('CDF', 'USD')),
  balance    numeric(18, 2) not null default 0 check (balance >= 0 and private.montant_valide(balance, currency)),
  created_at timestamptz not null default now(),
  unique nulls not distinct (user_id, currency)
);
comment on column public.cash_accounts.user_id is 'NULL = caisse principale';

create table public.cash_sessions (
  id              uuid primary key default gen_random_uuid(),
  account_id      uuid not null references public.cash_accounts (id),
  user_id         uuid not null references public.profiles (id),
  currency        text not null check (currency in ('CDF', 'USD')),
  business_date   date not null,
  status          text not null default 'open' check (status in ('open', 'counted', 'closed')),
  opening_balance numeric(18, 2) not null,
  opened_at       timestamptz not null default now(),
  counted_amount  numeric(18, 2) check (counted_amount >= 0),
  counted_by      uuid references public.profiles (id),
  counted_at      timestamptz,
  count_notes     text,
  check (status = 'open' or counted_amount is not null)
);
create unique index une_session_active_par_caisse on public.cash_sessions (account_id) where status <> 'closed';
create index on public.cash_sessions (user_id, business_date desc);

create table public.cash_closings (
  id                 uuid primary key default gen_random_uuid(),
  session_id         uuid not null references public.cash_sessions (id),
  currency           text not null check (currency in ('CDF', 'USD')),
  theoretical_amount numeric(18, 2) not null,
  counted_amount     numeric(18, 2) not null,
  gap                numeric(18, 2) not null generated always as (counted_amount - theoretical_amount) stored,
  transferred_amount numeric(18, 2) not null check (transferred_amount between 0 and counted_amount),
  notes              text,
  counted_by         uuid not null references public.profiles (id),
  validated_by       uuid not null references public.profiles (id),
  validated_at       timestamptz not null default now(),
  reopened_at        timestamptz,
  reopened_by        uuid references public.profiles (id),
  reopen_reason      text,
  check (counted_amount = theoretical_amount or notes is not null)
);
create unique index une_cloture_valide_par_session on public.cash_closings (session_id) where reopened_at is null;

create table public.expense_categories (
  id     uuid primary key,
  name   text not null unique check (length(btrim(name)) >= 2),
  active boolean not null default true
);

create table public.expenses (
  id            uuid primary key default gen_random_uuid(),
  reference     text not null unique,
  category_id   uuid not null references public.expense_categories (id),
  label         text not null check (length(btrim(label)) >= 2),
  currency      text not null check (currency in ('CDF', 'USD')),
  amount        numeric(18, 2) not null check (amount > 0 and private.montant_valide(amount, currency)),
  expense_date  date not null,
  notes         text,
  created_by    uuid not null references public.profiles (id),
  created_at    timestamptz not null default now(),
  cancelled_at  timestamptz,
  cancelled_by  uuid references public.profiles (id),
  cancel_reason text
);
create index on public.expenses (expense_date desc);
create index on public.expenses (category_id);

-- Change explicite entre caisses. Le taux est toujours « CDF pour 1 USD ».
create table public.currency_exchanges (
  id              uuid primary key default gen_random_uuid(),
  reference       text not null unique,
  from_account_id uuid not null references public.cash_accounts (id),
  to_account_id   uuid not null references public.cash_accounts (id),
  from_currency   text not null check (from_currency in ('CDF', 'USD')),
  to_currency     text not null check (to_currency in ('CDF', 'USD') and to_currency <> from_currency),
  from_amount     numeric(18, 2) not null check (from_amount > 0),
  rate            numeric(18, 6) not null check (rate > 0),
  to_amount       numeric(18, 2) not null check (to_amount > 0),
  created_by      uuid not null references public.profiles (id),
  created_at      timestamptz not null default now()
);

-- ------------------------------------------------------------------ journaux

create table public.stock_movements (
  id            bigint generated always as identity primary key,
  product_id    uuid not null references public.products (id),
  type          text not null check (type in ('purchase', 'purchase_cancel', 'sale', 'sale_cancel', 'breakage', 'loss', 'inventory')),
  delta         integer not null check (delta <> 0),
  balance_after integer not null check (balance_after >= 0),
  sale_id       uuid references public.sales (id),
  purchase_id   uuid references public.purchases (id),
  reason        text,
  created_by    uuid not null references public.profiles (id),
  created_at    timestamptz not null default now(),
  check ((type in ('sale', 'sale_cancel')) = (sale_id is not null)),
  check ((type in ('purchase', 'purchase_cancel')) = (purchase_id is not null)),
  check (type not in ('breakage', 'loss', 'inventory') or reason is not null)
);
create index on public.stock_movements (product_id, id desc);
create index on public.stock_movements (sale_id);
create index on public.stock_movements (purchase_id);

create table public.cash_movements (
  id                     bigint generated always as identity primary key,
  account_id             uuid not null references public.cash_accounts (id),
  session_id             uuid references public.cash_sessions (id),
  currency               text not null check (currency in ('CDF', 'USD')),
  type                   text not null check (type in (
    'sale', 'sale_cancel', 'repayment', 'repayment_cancel', 'expense', 'expense_cancel',
    'purchase', 'purchase_cancel', 'transfer', 'exchange', 'deposit', 'withdrawal',
    'closing_gap', 'closing_transfer', 'reopening')),
  amount                 numeric(18, 2) not null check (amount <> 0 and private.montant_valide(amount, currency)),
  balance_after          numeric(18, 2) not null check (balance_after >= 0),
  sale_id                uuid references public.sales (id),
  payment_id             uuid references public.payments (id),
  expense_id             uuid references public.expenses (id),
  purchase_id            uuid references public.purchases (id),
  exchange_id            uuid references public.currency_exchanges (id),
  closing_id             uuid references public.cash_closings (id),
  counterpart_account_id uuid references public.cash_accounts (id),
  reason                 text,
  created_by             uuid not null references public.profiles (id),
  created_at             timestamptz not null default now()
);
comment on column public.cash_movements.amount is 'Positif = entrée, négatif = sortie';
create index on public.cash_movements (account_id, id desc);
create index on public.cash_movements (session_id);
create index on public.cash_movements (created_at desc);

-- ------------------------------------------------ protection des historiques

select private.poser_protection(t::regclass) from unnest(array[
  'public.price_history', 'public.purchase_items', 'public.sale_items',
  'public.currency_exchanges', 'public.stock_movements', 'public.cash_movements']) t;
select private.poser_protection(t::regclass, 'cancelled_at', 'cancelled_by', 'cancel_reason')
from unnest(array['public.sales', 'public.purchases', 'public.payments', 'public.expenses']) t;
-- La colonne calculée « remaining » n'est pas encore renseignée dans NEW d'un déclencheur BEFORE.
select private.poser_protection('public.credits', 'repaid_amount', 'cancelled', 'remaining');
select private.poser_protection('public.cash_closings', 'reopened_at', 'reopened_by', 'reopen_reason', 'gap');

-- ------------------------------------- données de référence communiquées

with p as (
  insert into public.products (name, bottles_per_pack) values ('American Water', 12) returning id
), s as (
  insert into public.stock_balances (product_id) select id from p
)
insert into public.price_history (product_id, unit, currency, amount)
select p.id, v.unit, 'CDF', v.amount from p, (values ('pack', 4500), ('bottle', 500)) v (unit, amount);

insert into public.cash_accounts (currency) values ('CDF'), ('USD');
