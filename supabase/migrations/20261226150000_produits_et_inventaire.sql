-- Fiche produit et inventaire physique.

-- Le nombre de bouteilles par paquet ne change plus après la création : le
-- modifier fausserait la lecture des anciennes opérations.
create function public.enregistrer_produit(p_id uuid, p_name text, p_bottles_per_pack integer, p_active boolean default true) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_moi uuid := private.exiger_role('super_admin', 'admin'); v public.products;
begin
  if length(btrim(coalesce(p_name, ''))) < 2 then
    perform private.refuser('nom_invalide', 'Indiquez le nom du produit.');
  end if;
  if exists (select from public.products where lower(name) = lower(btrim(p_name)) and id <> p_id) then
    perform private.refuser('nom_existant', 'Un produit porte déjà ce nom.');
  end if;
  -- Le verrou du stock empêche une réception pendant la désactivation.
  perform from public.stock_balances where product_id = p_id for update;
  select * into v from public.products where id = p_id for update;
  if v.id is null then
    if coalesce(p_bottles_per_pack, 0) not between 1 and 1000 then
      perform private.refuser('paquet_invalide', 'Nombre de bouteilles par paquet invalide.');
    end if;
    insert into public.products (id, name, bottles_per_pack, active) values (p_id, btrim(p_name), p_bottles_per_pack, coalesce(p_active, true));
    insert into public.stock_balances (product_id) values (p_id);
  else
    if p_bottles_per_pack is distinct from v.bottles_per_pack then
      perform private.refuser('paquet_fige', 'Le nombre de bouteilles par paquet ne peut plus changer.');
    end if;
    if not coalesce(p_active, true) and exists (select from public.stock_balances where product_id = p_id and bottles > 0) then
      perform private.refuser('stock_restant', 'Ce produit a encore du stock : il ne peut pas être désactivé.');
    end if;
    update public.products set name = btrim(p_name), active = coalesce(p_active, true) where id = p_id;
  end if;
  perform private.auditer(v_moi, case when v.id is null then 'produit.creation' else 'produit.modification' end, 'products', p_id,
    jsonb_build_object('nom', btrim(p_name), 'bouteilles_par_paquet', p_bottles_per_pack, 'actif', coalesce(p_active, true)));
  return p_id;
end $$;

-- Inventaire : p_expected est le stock affiché au moment du comptage. S'il a
-- bougé entre-temps, l'écart serait faux : l'inventaire est refusé.
create function public.inventorier_stock(p_cle uuid, p_product_id uuid, p_counted integer, p_expected integer, p_reason text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_moi uuid := private.exiger_role('super_admin', 'admin'); v_deja jsonb; v_motif text; v_stock integer;
begin
  v_deja := private.idem_debut(p_cle, v_moi, 'inventaire', jsonb_build_array(p_product_id, p_counted, p_expected, p_reason));
  if v_deja is not null then return v_deja; end if;
  v_motif := private.motif(p_reason);
  if p_counted is null or p_counted not between 0 and 100000000 then
    perform private.refuser('quantite_invalide', 'Quantité comptée invalide.');
  end if;
  select bottles into v_stock from public.stock_balances where product_id = p_product_id for update;
  if v_stock is null then
    perform private.refuser('produit_introuvable', 'Produit introuvable.');
  end if;
  if v_stock is distinct from p_expected then
    perform private.refuser('stock_modifie', 'Le stock a changé pendant le comptage. Rechargez la page et recomptez.');
  end if;
  if p_counted <> v_stock then
    perform private.mouvement_stock(p_product_id, p_counted - v_stock, 'inventory', v_moi, p_reason => v_motif);
  end if;
  perform private.auditer(v_moi, 'stock.inventaire', 'products', p_product_id,
    jsonb_build_object('attendu', v_stock, 'compte', p_counted, 'motif', v_motif));
  return private.idem_fin(p_cle, jsonb_build_object('ecart', p_counted - v_stock, 'stock', p_counted));
end $$;

revoke execute on function public.enregistrer_produit, public.inventorier_stock from public, anon, service_role;
grant execute on function public.enregistrer_produit, public.inventorier_stock to authenticated;
