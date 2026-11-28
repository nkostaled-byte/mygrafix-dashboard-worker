-- ==================================================
-- MIGRATION: Order shipping status
-- ==================================================
-- Adds the fulfilment lifecycle used by the dashboard and the public
-- /track-order page. Run once in the Supabase SQL editor.

-- Drop any existing check constraint that mentions status, regardless of name.
do $$
declare constraint_name text;
begin
  for constraint_name in
    select conname
    from pg_constraint
    where conrelid = 'public.orders'::regclass
      and contype = 'c'
      and pg_get_constraintdef(oid) ilike '%status%'
  loop
    execute format('alter table public.orders drop constraint %I', constraint_name);
  end loop;
end $$;

alter table public.orders
  add constraint orders_status_check check (
    status in (
      'pending', 'new', 'paid', 'processing', 'ready',
      'out_for_delivery', 'delivered', 'completed', 'cancelled', 'refunded'
    )
  );

alter table public.orders
  add column if not exists status_updated_at timestamptz not null default now();

alter table public.orders
  add column if not exists fulfillment text null;

notify pgrst, 'reload schema';
