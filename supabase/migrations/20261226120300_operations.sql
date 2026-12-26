-- Opérations de stock, de vente et de caisse. Chaque fonction publique est une
-- transaction complète : droits, idempotence, contrôles, écritures, audit.
--
-- Ordre des verrous, identique partout pour éviter les interblocages :
-- vente/crédit → stock → compteur de reçu → caisse (par identifiant croissant).

-- ----------------------------------------------------------- écritures de base

create function private.mouvement_stock(p_product uuid, p_delta integer, p_type text, p_user uuid,
  p_sale uuid default null, p_purchase uuid default null, p_reason text default null) returns void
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
  insert into public.stock_movements (product_id, type, delta, balance_after, sale_id, purchase_id, reason, created_by)
  values (p_product, p_type, p_delta, v_solde + p_delta, p_sale, p_purchase, p_reason, p_user);
end $$;

-- Une caisse d'utilisateur exige une session dans l'état attendu ; la caisse
-- principale n'a pas de session. p_refs : colonnes de rattachement du mouvement.
create function private.mouvement_caisse(p_account uuid, p_currency text, p_amount numeric, p_type text, p_user uuid,
  p_refs jsonb default '{}', p_reason text default null, p_etat_session text default 'open') returns void
language plpgsql set search_path = '' as $$
declare v public.cash_accounts; v_session uuid;
begin
  select * into v from public.cash_accounts where id = p_account for update;
  if v.id is null then
    perform private.refuser('caisse_introuvable', 'Indiquez une caisse valide.');
  end if;
  if v.currency is distinct from p_currency then
    perform private.refuser('devise_differente', 'La devise de la caisse ne correspond pas à celle de l''opération.');
  end if;
  if v.user_id is not null then
    select id into v_session from public.cash_sessions where account_id = v.id and status = p_etat_session;
    if v_session is null then
      perform private.refuser('caisse_non_ouverte', 'Cette caisse n''est pas ouverte.');
    end if;
  end if;
  if v.balance + p_amount < 0 then
    perform private.refuser('caisse_insuffisante', 'Le solde de la caisse est insuffisant.');
  end if;
  update public.cash_accounts set balance = balance + p_amount where id = v.id;
  insert into public.cash_movements (account_id, session_id, currency, type, amount, balance_after,
    sale_id, payment_id, expense_id, purchase_id, exchange_id, closing_id, counterpart_account_id, reason, created_by)
  values (v.id, v_session, v.currency, p_type, p_amount, v.balance + p_amount,
    (p_refs ->> 'sale_id')::uuid, (p_refs ->> 'payment_id')::uuid, (p_refs ->> 'expense_id')::uuid,
    (p_refs ->> 'purchase_id')::uuid, (p_refs ->> 'exchange_id')::uuid, (p_refs ->> 'closing_id')::uuid,
    (p_refs ->> 'counterpart_account_id')::uuid, p_reason, p_user);
end $$;

-- Verrouille deux caisses dans un ordre fixe avant un mouvement double.
create function private.verrouiller_caisses(p_a uuid, p_b uuid) returns void
language plpgsql set search_path = '' as $$
begin
  if p_a = p_b then
    perform private.refuser('caisses_identiques', 'Choisissez deux caisses différentes.');
  end if;
  perform from public.cash_accounts where id in (p_a, p_b) order by id for update;
end $$;

create function private.caisse_principale(p_currency text) returns uuid
language sql stable set search_path = '' as $$
  select id from public.cash_accounts where user_id is null and currency = p_currency
$$;

-- Bloque toute nouvelle vente tant qu'une caisse d'un jour précédent n'est pas clôturée.
create function private.exiger_cloture_precedente(p_user uuid, p_jour date) returns void
language plpgsql stable set search_path = '' as $$
declare v_date date;
begin
  select min(business_date) into v_date from public.cash_sessions
  where user_id = p_user and status <> 'closed' and business_date < p_jour;
  if v_date is not null then
    perform private.refuser('cloture_en_retard', format('Clôturez d''abord la caisse du %s.', to_char(v_date, 'DD/MM/YYYY')));
  end if;
end $$;

-- Caisse de l'utilisateur, ouverte pour la journée de p_at.
create function private.ma_caisse(p_user uuid, p_currency text, p_at timestamptz) returns uuid
language plpgsql stable set search_path = '' as $$
declare v_id uuid;
begin
  select account_id into v_id from public.cash_sessions
  where user_id = p_user and currency = p_currency and status = 'open'
    and business_date = private.jour(p_at) and opened_at <= p_at + interval '5 minutes';
  if v_id is null then
    perform private.refuser('caisse_non_ouverte', 'Ouvrez d''abord votre caisse pour cette devise.');
  end if;
  return v_id;
end $$;

-- Articles : [{"product_id": …, "packs": 2, "bottles": 3}], regroupés par produit.
create function private.lire_articles(p_items jsonb)
returns table (product_id uuid, bottles_per_pack integer, packs integer, bottles integer)
language plpgsql stable set search_path = '' as $$
begin
  if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) not between 1 and 50 then
    perform private.refuser('articles_invalides', 'Ajoutez au moins un article.');
  end if;
  if exists (
    select from jsonb_array_elements(p_items) e
    where jsonb_typeof(e) <> 'object'
       or coalesce(e ->> 'packs', '0') !~ '^\d{1,6}$' or coalesce(e ->> 'bottles', '0') !~ '^\d{1,6}$'
       or not exists (select from public.products p where p.id::text = e ->> 'product_id' and p.active)
  ) then
    perform private.refuser('articles_invalides', 'Article ou quantité invalide.');
  end if;
  return query
    select p.id, p.bottles_per_pack, sum(coalesce(e ->> 'packs', '0')::integer)::integer,
           sum(coalesce(e ->> 'bottles', '0')::integer)::integer
    from jsonb_array_elements(p_items) e join public.products p on p.id::text = e ->> 'product_id'
    group by p.id order by p.id;
  if exists (
    select from jsonb_array_elements(p_items) e group by e ->> 'product_id'
    having sum(coalesce(e ->> 'packs', '0')::integer + coalesce(e ->> 'bottles', '0')::integer) = 0
  ) then
    perform private.refuser('articles_invalides', 'La quantité doit être supérieure à zéro.');
  end if;
end $$;

-- --------------------------------------------------------------------- stock

create function public.enregistrer_approvisionnement(p_cle uuid, p_items jsonb, p_supplier_id uuid default null,
  p_received_at timestamptz default null, p_currency text default null, p_total_cost numeric default null,
  p_pay_from_account uuid default null, p_notes text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_moi uuid := private.exiger_role('super_admin', 'admin');
  v_deja jsonb; v_id uuid; v_ref text; a record; v_total integer := 0;
begin
  v_deja := private.idem_debut(p_cle, v_moi, 'approvisionnement', jsonb_build_array(p_items, p_supplier_id,
    p_received_at, p_currency, p_total_cost, p_pay_from_account, p_notes));
  if v_deja is not null then return v_deja; end if;

  if p_total_cost is not null or p_currency is not null then
    perform private.exiger_montant(p_total_cost, p_currency, false);
  end if;
  if p_pay_from_account is not null and coalesce(p_total_cost, 0) = 0 then
    perform private.refuser('montant_invalide', 'Indiquez le coût pour payer depuis une caisse.');
  end if;
  if p_received_at > now() + interval '5 minutes' then
    perform private.refuser('date_invalide', 'La date de réception est dans le futur.');
  end if;

  v_ref := private.reference('A');
  insert into public.purchases (reference, supplier_id, received_at, currency, total_cost, paid, notes, created_by)
  values (v_ref, p_supplier_id, coalesce(p_received_at, now()), p_currency, p_total_cost, p_pay_from_account is not null,
    nullif(btrim(p_notes), ''), v_moi) returning id into v_id;

  for a in select * from private.lire_articles(p_items) loop
    if a.bottles > 0 then
      perform private.refuser('articles_invalides', 'Un approvisionnement contient des paquets complets.');
    end if;
    insert into public.purchase_items (purchase_id, product_id, packs, bottles)
    values (v_id, a.product_id, a.packs, a.packs * a.bottles_per_pack);
    perform private.mouvement_stock(a.product_id, a.packs * a.bottles_per_pack, 'purchase', v_moi, p_purchase => v_id);
    v_total := v_total + a.packs * a.bottles_per_pack;
  end loop;

  if p_pay_from_account is not null then
    perform private.mouvement_caisse(p_pay_from_account, p_currency, -p_total_cost, 'purchase', v_moi,
      jsonb_build_object('purchase_id', v_id));
  end if;
  perform private.auditer(v_moi, 'approvisionnement.creation', 'purchases', v_id,
    jsonb_build_object('reference', v_ref, 'bouteilles', v_total, 'cout', p_total_cost::text, 'devise', p_currency));
  return private.idem_fin(p_cle, jsonb_build_object('id', v_id, 'reference', v_ref, 'bouteilles', v_total));
end $$;

create function public.ajuster_stock(p_cle uuid, p_product_id uuid, p_type text, p_delta integer, p_reason text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_moi uuid := private.exiger_role('super_admin', 'admin'); v_deja jsonb; v_motif text; v_solde integer;
begin
  v_deja := private.idem_debut(p_cle, v_moi, 'ajustement_stock', jsonb_build_array(p_product_id, p_type, p_delta, p_reason));
  if v_deja is not null then return v_deja; end if;
  v_motif := private.motif(p_reason);
  if p_type is null or p_type not in ('breakage', 'loss', 'inventory') or coalesce(p_delta, 0) = 0
     or (p_type <> 'inventory' and p_delta > 0) then
    perform private.refuser('ajustement_invalide', 'Ajustement invalide : une casse ou une perte diminue le stock.');
  end if;
  perform private.mouvement_stock(p_product_id, p_delta, p_type, v_moi, p_reason => v_motif);
  select bottles into v_solde from public.stock_balances where product_id = p_product_id;
  perform private.auditer(v_moi, 'stock.ajustement', 'products', p_product_id,
    jsonb_build_object('type', p_type, 'bouteilles', p_delta, 'motif', v_motif));
  return private.idem_fin(p_cle, jsonb_build_object('stock', v_solde));
end $$;

-- -------------------------------------------------------------------- ventes

-- p_expected_total : total affiché au vendeur ; un écart refuse la vente.
-- p_sold_at : renseigné seulement pour une vente faite hors connexion.
create function public.enregistrer_vente(p_cle uuid, p_kind text, p_currency text, p_items jsonb, p_expected_total numeric,
  p_customer_id uuid default null, p_paid numeric default null, p_due_date date default null,
  p_sold_at timestamptz default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_moi uuid := private.exiger_role('super_admin', 'admin', 'seller');
  v_deja jsonb; v_at timestamptz := coalesce(p_sold_at, now());
  v_lignes jsonb := '[]'; v_total numeric := 0; v_paye numeric; v_prix numeric;
  v_id uuid; v_ref text; v_caisse uuid; v_paiement uuid; v_recu text; a record; u record;
begin
  v_deja := private.idem_debut(p_cle, v_moi, 'vente', jsonb_build_array(p_kind, p_currency, p_items, p_expected_total,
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

  perform private.exiger_cloture_precedente(v_moi, private.jour(v_at));
  if v_paye > 0 then
    v_caisse := private.ma_caisse(v_moi, p_currency, v_at);
  end if;

  v_ref := private.reference('V');
  insert into public.sales (reference, kind, customer_id, currency, total, paid_at_sale, sold_at, offline, sold_by)
  values (v_ref, p_kind, p_customer_id, p_currency, v_total, v_paye, v_at, p_sold_at is not null, v_moi) returning id into v_id;
  insert into public.sale_items (sale_id, product_id, unit, quantity, bottles, unit_price)
  select v_id, l.* from jsonb_to_recordset(v_lignes) l (product_id uuid, unit text, quantity integer, bottles integer, unit_price numeric);

  for a in select product_id, sum(bottles)::integer as n from public.sale_items where sale_id = v_id group by 1 order by 1 loop
    perform private.mouvement_stock(a.product_id, -a.n, 'sale', v_moi, p_sale => v_id);
  end loop;

  if v_paye < v_total then
    insert into public.credits (sale_id, customer_id, currency, initial_amount, due_date)
    values (v_id, p_customer_id, p_currency, v_total - v_paye, p_due_date);
  end if;
  if v_paye > 0 then
    v_recu := private.reference('R');
    insert into public.payments (reference, kind, sale_id, currency, amount, debt_after, received_by, paid_at)
    values (v_recu, 'sale', v_id, p_currency, v_paye, v_total - v_paye, v_moi, v_at) returning id into v_paiement;
    perform private.mouvement_caisse(v_caisse, p_currency, v_paye, 'sale', v_moi,
      jsonb_build_object('sale_id', v_id, 'payment_id', v_paiement));
  end if;

  perform private.auditer(v_moi, 'vente.creation', 'sales', v_id, jsonb_build_object('reference', v_ref, 'type', p_kind,
    'total', v_total::text, 'paye', v_paye::text, 'devise', p_currency, 'hors_connexion', p_sold_at is not null));
  return private.idem_fin(p_cle, jsonb_build_object('id', v_id, 'reference', v_ref, 'recu', v_recu, 'devise', p_currency,
    'total', v_total::numeric(18, 2)::text, 'paye', v_paye::numeric(18, 2)::text, 'reste', (v_total - v_paye)::numeric(18, 2)::text));
end $$;

create function public.enregistrer_remboursement(p_cle uuid, p_credit_id uuid, p_currency text, p_amount numeric) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_moi uuid := private.exiger_role('super_admin', 'admin', 'seller');
  v_deja jsonb; v public.credits; v_caisse uuid; v_id uuid; v_recu text; v_reste numeric;
begin
  if private.mon_role() = 'seller' and not exists (select from public.role_permissions
      where role = 'seller' and permission = 'remboursement.encaisser' and granted) then
    perform private.exiger_role('super_admin', 'admin');
  end if;
  v_deja := private.idem_debut(p_cle, v_moi, 'remboursement', jsonb_build_array(p_credit_id, p_currency, p_amount));
  if v_deja is not null then return v_deja; end if;

  perform private.exiger_montant(p_amount, p_currency);
  select * into v from public.credits where id = p_credit_id for update;
  if v.id is null or v.cancelled then
    perform private.refuser('credit_introuvable', 'Crédit introuvable ou annulé.');
  end if;
  if v.currency <> p_currency then
    perform private.refuser('devise_differente', 'Le remboursement doit être fait dans la devise de la dette.');
  end if;
  if p_amount > v.remaining then
    perform private.refuser('remboursement_excessif', format('Le remboursement dépasse la dette restante (%s).', v.remaining));
  end if;
  perform private.exiger_cloture_precedente(v_moi, private.jour(now()));
  v_caisse := private.ma_caisse(v_moi, p_currency, now());

  update public.credits set repaid_amount = repaid_amount + p_amount where id = v.id returning remaining into v_reste;
  v_recu := private.reference('R');
  insert into public.payments (reference, kind, sale_id, credit_id, currency, amount, debt_after, received_by)
  values (v_recu, 'repayment', v.sale_id, v.id, p_currency, p_amount, v_reste, v_moi) returning id into v_id;
  perform private.mouvement_caisse(v_caisse, p_currency, p_amount, 'repayment', v_moi, jsonb_build_object('payment_id', v_id));
  perform private.auditer(v_moi, 'remboursement.creation', 'payments', v_id,
    jsonb_build_object('reference', v_recu, 'montant', p_amount::text, 'devise', p_currency, 'reste', v_reste::text));
  return private.idem_fin(p_cle, jsonb_build_object('id', v_id, 'recu', v_recu, 'devise', p_currency,
    'montant', p_amount::numeric(18, 2)::text, 'reste', v_reste::text));
end $$;

-- ------------------------------------------------------------------ dépenses

create function public.enregistrer_depense(p_cle uuid, p_account_id uuid, p_category_id uuid, p_label text,
  p_currency text, p_amount numeric, p_expense_date date default null, p_notes text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_moi uuid := private.exiger_role('super_admin', 'admin'); v_deja jsonb; v_id uuid; v_ref text;
begin
  v_deja := private.idem_debut(p_cle, v_moi, 'depense', jsonb_build_array(p_account_id, p_category_id, p_label,
    p_currency, p_amount, p_expense_date, p_notes));
  if v_deja is not null then return v_deja; end if;
  perform private.exiger_montant(p_amount, p_currency);
  if p_expense_date > private.jour(now()) then
    perform private.refuser('date_invalide', 'La date de la dépense est dans le futur.');
  end if;
  if not exists (select from public.expense_categories where id = p_category_id and active) then
    perform private.refuser('categorie_introuvable', 'Choisissez une catégorie valide.');
  end if;
  v_ref := private.reference('D');
  insert into public.expenses (reference, category_id, label, currency, amount, expense_date, notes, created_by)
  values (v_ref, p_category_id, btrim(p_label), p_currency, p_amount, coalesce(p_expense_date, private.jour(now())),
    nullif(btrim(p_notes), ''), v_moi) returning id into v_id;
  perform private.mouvement_caisse(p_account_id, p_currency, -p_amount, 'expense', v_moi, jsonb_build_object('expense_id', v_id));
  perform private.auditer(v_moi, 'depense.creation', 'expenses', v_id,
    jsonb_build_object('reference', v_ref, 'montant', p_amount::text, 'devise', p_currency));
  return private.idem_fin(p_cle, jsonb_build_object('id', v_id, 'reference', v_ref));
end $$;

-- --------------------------------------------------------------- annulations
-- L'original est conservé et marqué annulé ; l'argent et le stock reviennent
-- par des mouvements inverses. p_account_id : caisse qui rend ou reçoit l'argent.

create function public.annuler_vente(p_cle uuid, p_sale_id uuid, p_reason text, p_account_id uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_moi uuid := private.exiger_role('super_admin', 'admin');
  v_deja jsonb; v_motif text; v public.sales; v_rendu numeric; a record;
begin
  v_deja := private.idem_debut(p_cle, v_moi, 'annulation_vente', jsonb_build_array(p_sale_id, p_reason, p_account_id));
  if v_deja is not null then return v_deja; end if;
  v_motif := private.motif(p_reason);
  select * into v from public.sales where id = p_sale_id for update;
  if v.id is null or v.cancelled_at is not null then
    perform private.refuser('deja_annule', 'Vente introuvable ou déjà annulée.');
  end if;
  update public.sales set cancelled_at = now(), cancelled_by = v_moi, cancel_reason = v_motif where id = v.id;
  -- Verrouille le crédit avant de lire les paiements : aucun remboursement ne peut s'intercaler.
  update public.credits set cancelled = true where sale_id = v.id;
  select coalesce(sum(amount), 0) into v_rendu from public.payments where sale_id = v.id and cancelled_at is null;
  update public.payments set cancelled_at = now(), cancelled_by = v_moi, cancel_reason = v_motif
  where sale_id = v.id and cancelled_at is null;
  for a in select product_id, sum(bottles)::integer as n from public.sale_items where sale_id = v.id group by 1 order by 1 loop
    perform private.mouvement_stock(a.product_id, a.n, 'sale_cancel', v_moi, p_sale => v.id, p_reason => v_motif);
  end loop;
  if v_rendu > 0 then
    perform private.mouvement_caisse(p_account_id, v.currency, -v_rendu, 'sale_cancel', v_moi, jsonb_build_object('sale_id', v.id), v_motif);
  end if;
  perform private.auditer(v_moi, 'vente.annulation', 'sales', v.id,
    jsonb_build_object('reference', v.reference, 'rendu', v_rendu::text, 'devise', v.currency, 'motif', v_motif));
  return private.idem_fin(p_cle, jsonb_build_object('id', v.id, 'rendu', v_rendu::numeric(18, 2)::text, 'devise', v.currency));
end $$;

create function public.annuler_remboursement(p_cle uuid, p_payment_id uuid, p_reason text, p_account_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_moi uuid := private.exiger_role('super_admin', 'admin'); v_deja jsonb; v_motif text; v public.payments; v_reste numeric;
begin
  v_deja := private.idem_debut(p_cle, v_moi, 'annulation_remboursement', jsonb_build_array(p_payment_id, p_reason, p_account_id));
  if v_deja is not null then return v_deja; end if;
  v_motif := private.motif(p_reason);
  perform from public.credits where id = (select credit_id from public.payments where id = p_payment_id) for update;
  select * into v from public.payments where id = p_payment_id for update;
  if v.id is null or v.kind <> 'repayment' or v.cancelled_at is not null then
    perform private.refuser('deja_annule', 'Remboursement introuvable ou déjà annulé.');
  end if;
  update public.payments set cancelled_at = now(), cancelled_by = v_moi, cancel_reason = v_motif where id = v.id;
  update public.credits set repaid_amount = repaid_amount - v.amount where id = v.credit_id returning remaining into v_reste;
  perform private.mouvement_caisse(p_account_id, v.currency, -v.amount, 'repayment_cancel', v_moi, jsonb_build_object('payment_id', v.id), v_motif);
  perform private.auditer(v_moi, 'remboursement.annulation', 'payments', v.id, jsonb_build_object('reference', v.reference, 'motif', v_motif));
  return private.idem_fin(p_cle, jsonb_build_object('id', v.id, 'reste', v_reste::text));
end $$;

create function public.annuler_depense(p_cle uuid, p_expense_id uuid, p_reason text, p_account_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_moi uuid := private.exiger_role('super_admin', 'admin'); v_deja jsonb; v_motif text; v public.expenses;
begin
  v_deja := private.idem_debut(p_cle, v_moi, 'annulation_depense', jsonb_build_array(p_expense_id, p_reason, p_account_id));
  if v_deja is not null then return v_deja; end if;
  v_motif := private.motif(p_reason);
  select * into v from public.expenses where id = p_expense_id for update;
  if v.id is null or v.cancelled_at is not null then
    perform private.refuser('deja_annule', 'Dépense introuvable ou déjà annulée.');
  end if;
  update public.expenses set cancelled_at = now(), cancelled_by = v_moi, cancel_reason = v_motif where id = v.id;
  perform private.mouvement_caisse(p_account_id, v.currency, v.amount, 'expense_cancel', v_moi, jsonb_build_object('expense_id', v.id), v_motif);
  perform private.auditer(v_moi, 'depense.annulation', 'expenses', v.id, jsonb_build_object('reference', v.reference, 'motif', v_motif));
  return private.idem_fin(p_cle, jsonb_build_object('id', v.id));
end $$;

create function public.annuler_approvisionnement(p_cle uuid, p_purchase_id uuid, p_reason text, p_account_id uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_moi uuid := private.exiger_role('super_admin', 'admin'); v_deja jsonb; v_motif text; v public.purchases; a record;
begin
  v_deja := private.idem_debut(p_cle, v_moi, 'annulation_approvisionnement', jsonb_build_array(p_purchase_id, p_reason, p_account_id));
  if v_deja is not null then return v_deja; end if;
  v_motif := private.motif(p_reason);
  select * into v from public.purchases where id = p_purchase_id for update;
  if v.id is null or v.cancelled_at is not null then
    perform private.refuser('deja_annule', 'Approvisionnement introuvable ou déjà annulé.');
  end if;
  update public.purchases set cancelled_at = now(), cancelled_by = v_moi, cancel_reason = v_motif where id = v.id;
  for a in select product_id, bottles from public.purchase_items where purchase_id = v.id order by product_id loop
    perform private.mouvement_stock(a.product_id, -a.bottles, 'purchase_cancel', v_moi, p_purchase => v.id, p_reason => v_motif);
  end loop;
  if v.paid then
    perform private.mouvement_caisse(p_account_id, v.currency, v.total_cost, 'purchase_cancel', v_moi, jsonb_build_object('purchase_id', v.id), v_motif);
  end if;
  perform private.auditer(v_moi, 'approvisionnement.annulation', 'purchases', v.id, jsonb_build_object('reference', v.reference, 'motif', v_motif));
  return private.idem_fin(p_cle, jsonb_build_object('id', v.id));
end $$;

-- ------------------------------------------------------- caisses et clôtures

create function public.ouvrir_caisse(p_currency text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_moi uuid := private.exiger_role('super_admin', 'admin', 'seller'); v public.cash_accounts; s public.cash_sessions;
begin
  perform private.exiger_montant(0, p_currency, false);
  insert into public.cash_accounts (user_id, currency) values (v_moi, p_currency) on conflict (user_id, currency) do nothing;
  select * into v from public.cash_accounts where user_id = v_moi and currency = p_currency for update;
  perform private.exiger_cloture_precedente(v_moi, private.jour(now()));
  select * into s from public.cash_sessions where account_id = v.id and status <> 'closed';
  if s.status = 'counted' then
    perform private.refuser('cloture_en_attente', 'Le comptage de cette caisse attend une validation.');
  end if;
  if s.id is null then
    insert into public.cash_sessions (account_id, user_id, currency, business_date, opening_balance)
    values (v.id, v_moi, p_currency, private.jour(now()), v.balance) returning * into s;
    perform private.auditer(v_moi, 'caisse.ouverture', 'cash_sessions', s.id,
      jsonb_build_object('devise', p_currency, 'solde', v.balance::text));
  end if;
  return jsonb_build_object('session_id', s.id, 'account_id', v.id, 'solde_ouverture', s.opening_balance::text);
end $$;

-- Verrouille la caisse puis la session, et vérifie l'état de celle-ci.
create function private.verrouiller_session(p_session uuid, p_etat text) returns public.cash_sessions
language plpgsql set search_path = '' as $$
declare s public.cash_sessions;
begin
  perform from public.cash_accounts where id = (select account_id from public.cash_sessions where id = p_session) for update;
  select * into s from public.cash_sessions where id = p_session for update;
  if s.id is null or s.status <> p_etat then
    perform private.refuser('etat_caisse', 'Cette opération n''est pas possible dans l''état actuel de la caisse.');
  end if;
  return s;
end $$;

-- Étape 1 : le détenteur (ou un responsable) saisit le montant compté. La caisse est figée.
create function public.compter_caisse(p_session_id uuid, p_counted numeric, p_notes text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare v_moi uuid := private.exiger_role('super_admin', 'admin', 'seller'); s public.cash_sessions;
begin
  if private.mon_role() = 'seller' and not exists (select from public.cash_sessions where id = p_session_id and user_id = v_moi) then
    perform private.exiger_role('super_admin', 'admin');
  end if;
  s := private.verrouiller_session(p_session_id, 'open');
  perform private.exiger_montant(p_counted, s.currency, false);
  update public.cash_sessions set status = 'counted', counted_amount = p_counted, counted_by = v_moi,
    counted_at = now(), count_notes = nullif(btrim(p_notes), '') where id = s.id;
  perform private.auditer(v_moi, 'caisse.comptage', 'cash_sessions', s.id,
    jsonb_build_object('compte', p_counted::text, 'devise', s.currency));
end $$;

-- Étape 2a : le responsable renvoie le comptage à refaire.
create function public.renvoyer_comptage(p_session_id uuid, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare v_moi uuid := private.exiger_role('super_admin', 'admin'); s public.cash_sessions; v_motif text := private.motif(p_reason);
begin
  s := private.verrouiller_session(p_session_id, 'counted');
  update public.cash_sessions set status = 'open', counted_amount = null, counted_by = null, counted_at = null, count_notes = null where id = s.id;
  perform private.auditer(v_moi, 'caisse.comptage_renvoye', 'cash_sessions', s.id,
    jsonb_build_object('compte', s.counted_amount::text, 'motif', v_motif));
end $$;

-- Étape 2b : le responsable valide. L'écart est enregistré, puis l'argent est
-- versé à la caisse principale, sauf le fonds laissé au détenteur.
create function public.valider_cloture(p_cle uuid, p_session_id uuid, p_expected_theoretical numeric, p_float_left numeric default 0,
  p_notes text default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_moi uuid := private.exiger_role('super_admin', 'admin');
  v_deja jsonb; s public.cash_sessions; v_theorique numeric; v_id uuid; v_verse numeric; v_notes text; v_principale uuid; v_refs jsonb;
begin
  v_deja := private.idem_debut(p_cle, v_moi, 'cloture', jsonb_build_array(p_session_id, p_expected_theoretical, p_float_left, p_notes));
  if v_deja is not null then return v_deja; end if;
  select account_id, private.caisse_principale(currency) into s.account_id, v_principale from public.cash_sessions where id = p_session_id;
  perform private.verrouiller_caisses(s.account_id, v_principale);
  s := private.verrouiller_session(p_session_id, 'counted');
  select balance into v_theorique from public.cash_accounts where id = s.account_id;
  -- Le responsable valide exactement les chiffres qu'il a sous les yeux.
  if p_expected_theoretical is distinct from v_theorique then
    perform private.refuser('solde_different', format('Le solde théorique est %s. Rechargez avant de valider.', v_theorique));
  end if;
  perform private.exiger_montant(p_float_left, s.currency, false);
  if p_float_left > s.counted_amount then
    perform private.refuser('montant_invalide', 'Le fonds laissé dépasse le montant compté.');
  end if;
  v_notes := nullif(concat_ws(' — ', s.count_notes, nullif(btrim(p_notes), '')), '');
  if s.counted_amount <> v_theorique and v_notes is null then
    perform private.refuser('ecart_a_justifier', 'Expliquez l''écart avant de valider la clôture.');
  end if;
  v_verse := s.counted_amount - p_float_left;

  insert into public.cash_closings (session_id, currency, theoretical_amount, counted_amount, transferred_amount, notes, counted_by, validated_by)
  values (s.id, s.currency, v_theorique, s.counted_amount, v_verse, v_notes, s.counted_by, v_moi) returning id into v_id;
  v_refs := jsonb_build_object('closing_id', v_id);
  if s.counted_amount <> v_theorique then
    perform private.mouvement_caisse(s.account_id, s.currency, s.counted_amount - v_theorique, 'closing_gap', v_moi, v_refs, v_notes, 'counted');
  end if;
  if v_verse > 0 then
    perform private.mouvement_caisse(s.account_id, s.currency, -v_verse, 'closing_transfer', v_moi,
      v_refs || jsonb_build_object('counterpart_account_id', v_principale), null, 'counted');
    perform private.mouvement_caisse(v_principale, s.currency, v_verse, 'closing_transfer', v_moi,
      v_refs || jsonb_build_object('counterpart_account_id', s.account_id));
  end if;
  update public.cash_sessions set status = 'closed' where id = s.id;
  perform private.auditer(v_moi, 'caisse.cloture', 'cash_closings', v_id, jsonb_build_object('devise', s.currency,
    'theorique', v_theorique::text, 'compte', s.counted_amount::text, 'ecart', (s.counted_amount - v_theorique)::text, 'verse', v_verse::text));
  return private.idem_fin(p_cle, jsonb_build_object('id', v_id, 'devise', s.currency, 'theorique', v_theorique::text,
    'compte', s.counted_amount::text, 'ecart', (s.counted_amount - v_theorique)::text, 'verse', v_verse::numeric(18, 2)::text));
end $$;

-- Réouverture exceptionnelle de la dernière session d'une caisse.
create function public.rouvrir_caisse(p_cle uuid, p_session_id uuid, p_reason text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_moi uuid := private.exiger_role('super_admin'); v_deja jsonb; v_motif text; s public.cash_sessions; c public.cash_closings; v_principale uuid; v_refs jsonb;
begin
  v_deja := private.idem_debut(p_cle, v_moi, 'reouverture', jsonb_build_array(p_session_id, p_reason));
  if v_deja is not null then return v_deja; end if;
  v_motif := private.motif(p_reason);
  select account_id, private.caisse_principale(currency) into s.account_id, v_principale from public.cash_sessions where id = p_session_id;
  perform private.verrouiller_caisses(s.account_id, v_principale);
  s := private.verrouiller_session(p_session_id, 'closed');
  if exists (select from public.cash_sessions where account_id = s.account_id and opened_at > s.opened_at) then
    perform private.refuser('session_suivante', 'Une session plus récente existe : cette caisse ne peut plus être rouverte.');
  end if;
  select * into c from public.cash_closings where session_id = s.id and reopened_at is null;
  update public.cash_sessions set status = 'open', counted_amount = null, counted_by = null, counted_at = null, count_notes = null where id = s.id;
  update public.cash_closings set reopened_at = now(), reopened_by = v_moi, reopen_reason = v_motif where id = c.id;
  v_refs := jsonb_build_object('closing_id', c.id);
  if c.transferred_amount > 0 then
    perform private.mouvement_caisse(v_principale, s.currency, -c.transferred_amount, 'reopening', v_moi,
      v_refs || jsonb_build_object('counterpart_account_id', s.account_id), v_motif);
    perform private.mouvement_caisse(s.account_id, s.currency, c.transferred_amount, 'reopening', v_moi,
      v_refs || jsonb_build_object('counterpart_account_id', v_principale), v_motif);
  end if;
  if c.gap <> 0 then
    perform private.mouvement_caisse(s.account_id, s.currency, -c.gap, 'reopening', v_moi, v_refs, v_motif);
  end if;
  perform private.auditer(v_moi, 'caisse.reouverture', 'cash_sessions', s.id, jsonb_build_object('motif', v_motif));
  return private.idem_fin(p_cle, jsonb_build_object('session_id', s.id));
end $$;

create function public.transferer_fonds(p_cle uuid, p_from_account uuid, p_to_account uuid, p_currency text, p_amount numeric, p_reason text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_moi uuid := private.exiger_role('super_admin', 'admin'); v_deja jsonb; v_motif text;
begin
  v_deja := private.idem_debut(p_cle, v_moi, 'transfert', jsonb_build_array(p_from_account, p_to_account, p_currency, p_amount, p_reason));
  if v_deja is not null then return v_deja; end if;
  v_motif := private.motif(p_reason);
  perform private.exiger_montant(p_amount, p_currency);
  perform private.verrouiller_caisses(p_from_account, p_to_account);
  perform private.mouvement_caisse(p_from_account, p_currency, -p_amount, 'transfer', v_moi, jsonb_build_object('counterpart_account_id', p_to_account), v_motif);
  perform private.mouvement_caisse(p_to_account, p_currency, p_amount, 'transfer', v_moi, jsonb_build_object('counterpart_account_id', p_from_account), v_motif);
  perform private.auditer(v_moi, 'caisse.transfert', 'cash_accounts', p_from_account,
    jsonb_build_object('vers', p_to_account, 'montant', p_amount::text, 'devise', p_currency, 'motif', v_motif));
  return private.idem_fin(p_cle, jsonb_build_object('ok', true));
end $$;

-- Argent qui entre ou sort de l'activité : fonds de départ, banque, propriétaire.
-- Toujours par la caisse principale. Montant positif = apport, négatif = retrait.
create function public.mouvement_externe(p_cle uuid, p_currency text, p_amount numeric, p_reason text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_moi uuid := private.exiger_role('super_admin', 'admin'); v_deja jsonb; v_motif text; v_caisse uuid;
begin
  v_deja := private.idem_debut(p_cle, v_moi, 'mouvement_externe', jsonb_build_array(p_currency, p_amount, p_reason));
  if v_deja is not null then return v_deja; end if;
  v_motif := private.motif(p_reason);
  perform private.exiger_montant(abs(p_amount), p_currency);
  v_caisse := private.caisse_principale(p_currency);
  perform private.mouvement_caisse(v_caisse, p_currency, p_amount, case when p_amount > 0 then 'deposit' else 'withdrawal' end, v_moi, '{}', v_motif);
  perform private.auditer(v_moi, 'caisse.mouvement_externe', 'cash_accounts', v_caisse,
    jsonb_build_object('montant', p_amount::text, 'devise', p_currency, 'motif', v_motif));
  return private.idem_fin(p_cle, jsonb_build_object('ok', true));
end $$;

-- p_rate : nombre de CDF pour 1 USD, dans les deux sens. Le serveur calcule le montant converti.
create function public.enregistrer_change(p_cle uuid, p_from_account uuid, p_to_account uuid, p_from_currency text,
  p_from_amount numeric, p_rate numeric) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_moi uuid := private.exiger_role('super_admin', 'admin'); v_deja jsonb; v_vers text; v_montant numeric; v_id uuid; v_ref text; v_refs jsonb;
begin
  v_deja := private.idem_debut(p_cle, v_moi, 'change', jsonb_build_array(p_from_account, p_to_account, p_from_currency, p_from_amount, p_rate));
  if v_deja is not null then return v_deja; end if;
  perform private.exiger_montant(p_from_amount, p_from_currency);
  if not coalesce(p_rate > 0 and p_rate < 1e9 and p_rate = round(p_rate, 6), false) then
    perform private.refuser('taux_invalide', 'Taux de change invalide.');
  end if;
  v_vers := case p_from_currency when 'USD' then 'CDF' else 'USD' end;
  v_montant := case p_from_currency when 'USD' then round(p_from_amount * p_rate, 0) else round(p_from_amount / p_rate, 2) end;
  perform private.exiger_montant(v_montant, v_vers);
  v_ref := private.reference('C');
  perform private.verrouiller_caisses(p_from_account, p_to_account);
  insert into public.currency_exchanges (reference, from_account_id, to_account_id, from_currency, to_currency, from_amount, rate, to_amount, created_by)
  values (v_ref, p_from_account, p_to_account, p_from_currency, v_vers, p_from_amount, p_rate, v_montant, v_moi) returning id into v_id;
  v_refs := jsonb_build_object('exchange_id', v_id);
  perform private.mouvement_caisse(p_from_account, p_from_currency, -p_from_amount, 'exchange', v_moi, v_refs || jsonb_build_object('counterpart_account_id', p_to_account));
  perform private.mouvement_caisse(p_to_account, v_vers, v_montant, 'exchange', v_moi, v_refs || jsonb_build_object('counterpart_account_id', p_from_account));
  perform private.auditer(v_moi, 'change.creation', 'currency_exchanges', v_id, jsonb_build_object('reference', v_ref,
    'origine', p_from_amount::text || ' ' || p_from_currency, 'converti', v_montant::text || ' ' || v_vers, 'taux', p_rate::text));
  return private.idem_fin(p_cle, jsonb_build_object('id', v_id, 'reference', v_ref, 'devise', v_vers, 'converti', v_montant::numeric(18, 2)::text));
end $$;

-- ---------------------------------------------------------------- cohérence

-- Recalcule les soldes depuis les journaux. Aucune ligne = tout concorde.
create function private.anomalies() returns table (controle text, objet uuid, attendu numeric, constate numeric)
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
$$;

create function public.controler_coherence() returns table (controle text, objet uuid, attendu text, constate text)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.exiger_role('super_admin', 'admin');
  return query select a.controle, a.objet, a.attendu::text, a.constate::text from private.anomalies() a;
end $$;
