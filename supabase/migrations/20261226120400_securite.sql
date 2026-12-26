-- RLS et droits. Les utilisateurs lisent selon leur rôle et n'écrivent jamais
-- directement : toute écriture passe par les fonctions de l'API.

do $$
declare t text;
begin
  for t in select tablename from pg_tables where schemaname = 'public' loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated, service_role', t);
    execute format('grant select on public.%I to authenticated', t);
  end loop;
end $$;

revoke execute on all functions in schema public from public, anon, authenticated, service_role;
revoke execute on all functions in schema private from public, anon, authenticated, service_role;

-- Seule fonction interne utilisée par les politiques de lecture.
grant usage on schema private to authenticated;
grant execute on function private.mon_role() to authenticated;

grant execute on function
  public.verifier_creation_compte, public.creer_profil, public.modifier_compte, public.definir_permission,
  public.definir_prix, public.enregistrer_client, public.enregistrer_fournisseur, public.enregistrer_categorie_depense,
  public.enregistrer_approvisionnement, public.ajuster_stock, public.enregistrer_vente, public.enregistrer_remboursement,
  public.enregistrer_depense, public.annuler_vente, public.annuler_remboursement, public.annuler_depense,
  public.annuler_approvisionnement, public.ouvrir_caisse, public.compter_caisse, public.renvoyer_comptage,
  public.valider_cloture, public.rouvrir_caisse, public.transferer_fonds, public.mouvement_externe,
  public.enregistrer_change, public.controler_coherence
to authenticated;

-- Tout compte actif.
do $$
declare t text;
begin
  foreach t in array array['roles', 'role_permissions', 'products', 'price_history', 'stock_balances', 'customers', 'credits'] loop
    execute format('create policy lecture on public.%I for select to authenticated using ((select private.mon_role()) is not null)', t);
  end loop;
  -- Responsables seulement.
  foreach t in array array['suppliers', 'purchases', 'purchase_items', 'stock_movements', 'expense_categories', 'expenses', 'currency_exchanges'] loop
    execute format('create policy lecture on public.%I for select to authenticated using ((select private.mon_role()) in (''super_admin'', ''admin''))', t);
  end loop;
end $$;

create policy lecture on public.audit_logs for select to authenticated
  using ((select private.mon_role()) = 'super_admin');

-- Chacun lit son profil, même désactivé, pour que l'écran puisse l'expliquer.
create policy lecture on public.profiles for select to authenticated
  using (id = (select auth.uid()) or (select private.mon_role()) in ('super_admin', 'admin'));

-- Un vendeur actif lit ses propres opérations.
create policy lecture on public.sales for select to authenticated using (
  (select private.mon_role()) in ('super_admin', 'admin')
  or ((select private.mon_role()) = 'seller' and sold_by = (select auth.uid())));
create policy lecture on public.sale_items for select to authenticated using (
  exists (select from public.sales s where s.id = sale_id));
create policy lecture on public.payments for select to authenticated using (
  (select private.mon_role()) in ('super_admin', 'admin')
  or ((select private.mon_role()) = 'seller' and received_by = (select auth.uid())));
create policy lecture on public.cash_accounts for select to authenticated using (
  (select private.mon_role()) in ('super_admin', 'admin')
  or ((select private.mon_role()) = 'seller' and user_id = (select auth.uid())));
create policy lecture on public.cash_sessions for select to authenticated using (
  (select private.mon_role()) in ('super_admin', 'admin')
  or ((select private.mon_role()) = 'seller' and user_id = (select auth.uid())));
create policy lecture on public.cash_movements for select to authenticated using (
  exists (select from public.cash_accounts a where a.id = account_id));
create policy lecture on public.cash_closings for select to authenticated using (
  exists (select from public.cash_sessions s where s.id = session_id));
