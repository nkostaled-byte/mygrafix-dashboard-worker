-- ==================================================
-- MIGRATION: Site publish gate
-- ==================================================
-- Saving a product only writes to Supabase. A build (and therefore a site
-- update) happens only when POST /api/publish is called, so a hundred edits in
-- one session cost one deploy.
--
-- Deliberately a separate table, not columns on `clients`: deploy_hook_url is a
-- capability (anyone with it can start builds) and `clients` is read by the
-- dashboard with the anon key. With RLS enabled and no policies, only the
-- Worker's service role can read this table.
--
-- Run once in the Supabase SQL editor.

create table if not exists public.client_sites (
  client_id text primary key references public.clients(client_id) on delete cascade,
  deploy_hook_url text not null,
  last_published_at timestamptz null,
  has_unpublished_changes boolean not null default false
);

alter table public.client_sites enable row level security;
-- No policies on purpose: service role only.

notify pgrst, 'reload schema';

-- --------------------------------------------------
-- Register a client's site (replace the hook URL with the one from
-- Cloudflare: Workers & Pages -> the site's project -> Settings ->
-- Build -> Deploy hook). Clients with no hosted website get no row.
-- --------------------------------------------------
-- insert into public.client_sites (client_id, deploy_hook_url)
-- values ('nonise-florist', 'https://api.cloudflare.com/client/v4/pages/webhooks/deploy_hooks/REPLACE_ME')
-- on conflict (client_id) do update set deploy_hook_url = excluded.deploy_hook_url;
