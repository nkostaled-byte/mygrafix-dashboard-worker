-- ==================================================
-- MIGRATION: Storefront fields on products
-- ==================================================
-- The dashboard's products table is shaped for POS/inventory. The public
-- product page also needs a stable URL, body copy, and a contents list.
--
-- Deliberately only three columns. Everything else the storefront renders is
-- either already present (name, price, category, image_url, is_hidden,
-- display_on_website) or derived (short description, alt text, in-stock).
--
-- Run once in the Supabase SQL editor.

alter table public.products
  add column if not exists slug text,
  add column if not exists description text not null default '',
  add column if not exists whats_included jsonb not null default '[]'::jsonb;

-- slug is the canonical URL (/product/<slug>) and appears in the sitemap,
-- internal links and Product JSON-LD. It must be unique per client and must
-- never be regenerated from the product name: renaming a product would 404
-- every existing ranking. Partial index keeps it nullable for rows that are
-- not published to the website.
create unique index if not exists products_client_slug_key
  on public.products (client_id, slug)
  where slug is not null;

notify pgrst, 'reload schema';

-- --------------------------------------------------
-- SLUGS: DO NOT backfill these from `name`.
-- --------------------------------------------------
-- For nonise-florist the live URLs already exist and are indexed. Their slugs
-- are the values in:
--   nonise-florist/src/data/noniseData.ts   (the `slug:` field per product)
-- e.g. "50 Red & White Roses with Gypsophila" is /product/50-roses-with-gyp,
-- and deriving a slug from the name would produce
-- /product/50-red-white-roses-with-gypsophila instead - a 404 on every ranking.
--
-- Products that still need a slug:
--
--   select id, name, sku
--   from public.products
--   where client_id = 'nonise-florist' and slug is null
--   order by name;
--
-- Set them explicitly, matching the live URL:
--
--   update public.products
--   set slug = '50-roses-with-gyp'
--   where client_id = 'nonise-florist' and sku = 'SKU-XXXX';
--
-- Only rows with display_on_website = true need a slug. Private inventory rows
-- can stay null.
