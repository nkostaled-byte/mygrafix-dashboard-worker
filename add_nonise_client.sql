-- ==================================================
-- Add Nonise Florist as a client (for order emails)
-- ==================================================
-- Run this once in the Supabase SQL editor for the
-- My Grafix project, then set ORDER_NOTIFY_SECRET on
-- both Workers.
--
-- Only the fields used by the notification emails are
-- required; auth_user_id stays NULL because Nonise
-- does not need a dashboard login.

alter table public.clients
  add column if not exists website_url text null default '',
  add column if not exists country text null,
  add column if not exists currency text null,
  add column if not exists timezone text null;

insert into public.clients (
  client_id,
  auth_user_id,
  business_name,
  owner_email,
  reply_email,
  active,
  logo_url,
  primary_color,
  secondary_color,
  hero_title,
  hero_subtitle,
  phone,
  address,
  opening_hours,
  business_type,
  website_url,
  country,
  currency,
  timezone
) values (
  'nonise-florist',
  null,
  'Nonise Florist',
  'info@noniseflorist.com',
  'info@noniseflorist.com',
  true,
  'https://noniseflorist.com/assets/nonise/logo.webp',
  '#2F1B2E',
  '#FDFBF7',
  'Let Beauty Bloom',
  'Pietermaritzburg florist',
  '+27 (0) 82 321 8905',
  'Shop 1, 47-49 Peter Kerchhoff Street, Pietermaritzburg, 3201, South Africa',
  'Mon-Fri 8:00-16:30; Sat 8:00-13:00',
  'florist',
  'https://noniseflorist.com',
  'South Africa',
  'ZAR',
  'Africa/Johannesburg'
)
on conflict (client_id) do update set
  business_name = excluded.business_name,
  owner_email = excluded.owner_email,
  reply_email = excluded.reply_email,
  active = excluded.active,
  logo_url = excluded.logo_url,
  primary_color = excluded.primary_color,
  secondary_color = excluded.secondary_color,
  phone = excluded.phone,
  address = excluded.address,
  opening_hours = excluded.opening_hours,
  business_type = excluded.business_type,
  website_url = excluded.website_url,
  country = excluded.country,
  currency = excluded.currency,
  timezone = excluded.timezone,
  updated_at = now();

notify pgrst, 'reload schema';

-- Change owner_email above if Nonise should be notified at a
-- different inbox (for example noniseflorist@gmail.com).
