-- Application tables and constraints. Supabase Auth and Storage own their system schemas.
create schema if not exists app_private;
revoke all on schema app_private from public, anon;
grant usage on schema app_private to authenticated, service_role;

create extension if not exists unaccent with schema extensions;
create extension if not exists pg_trgm with schema extensions;
grant usage on schema extensions to authenticated, service_role;

create or replace function app_private.normalize_search(value text)
returns text
language sql immutable strict
set search_path = ''
as $$
  select lower(extensions.unaccent('extensions.unaccent'::regdictionary, value));
$$;
revoke all on function app_private.normalize_search(text) from public, anon;
grant execute on function app_private.normalize_search(text) to authenticated, service_role;

create table if not exists public.admin_users (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references auth.users(id) on delete restrict,
  role text not null check (role in ('owner', 'editor')),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.cities (
  id uuid primary key default gen_random_uuid(),
  name text not null check (btrim(name) <> ''),
  slug text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  state char(2) not null check (state ~ '^[A-Z]{2}$'),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);

create table if not exists public.categories (
  id uuid primary key default gen_random_uuid(),
  name text not null check (btrim(name) <> ''),
  slug text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  sort_order integer not null default 0,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);

create table if not exists public.plans (
  id uuid primary key default gen_random_uuid(),
  name text not null check (btrim(name) <> ''),
  slug text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  price_cents integer not null default 0 check (price_cents >= 0),
  billing_period text not null default 'monthly' check (billing_period in ('monthly', 'yearly', 'one_time')),
  max_active_flyers integer check (max_active_flyers > 0),
  benefits jsonb not null default '{}' check (jsonb_typeof(benefits) = 'object'),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);

create table if not exists public.supermarkets (
  id uuid primary key default gen_random_uuid(),
  city_id uuid not null references public.cities(id) on delete restrict,
  category_id uuid not null references public.categories(id) on delete restrict,
  plan_id uuid references public.plans(id) on delete restrict,
  name text not null check (btrim(name) <> ''),
  search_name text generated always as (app_private.normalize_search(name)) stored,
  slug text not null check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  logo_url text,
  address text,
  phone text,
  whatsapp text,
  website_url text,
  social_links jsonb not null default '{}' check (jsonb_typeof(social_links) = 'object'),
  description text,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  unique (city_id, slug),
  unique (id, city_id)
);

create table if not exists public.flyers (
  id uuid primary key default gen_random_uuid(),
  city_id uuid not null references public.cities(id) on delete restrict,
  supermarket_id uuid not null,
  category_id uuid not null references public.categories(id) on delete restrict,
  title text not null check (btrim(title) <> ''),
  slug text not null check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  description text,
  status text not null default 'draft' check (status in ('draft', 'scheduled', 'published', 'unpublished')),
  valid_from timestamptz,
  valid_until timestamptz,
  validity_source text check (validity_source in ('ai', 'ocr', 'manual', 'default')),
  validity_confidence numeric(4,3) check (validity_confidence between 0 and 1),
  validity_evidence text,
  purge_failed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  unique (city_id, slug),
  foreign key (supermarket_id, city_id) references public.supermarkets(id, city_id) on delete restrict,
  check (valid_until >= valid_from),
  check (status not in ('scheduled', 'published') or (valid_from is not null and valid_until is not null))
);

create table if not exists public.flyer_files (
  id uuid primary key default gen_random_uuid(),
  flyer_id uuid not null references public.flyers(id) on delete cascade,
  storage_path text not null unique,
  mime_type text not null check (mime_type in ('image/jpeg', 'image/png', 'image/webp', 'application/pdf')),
  size_bytes bigint not null check (size_bytes > 0),
  width integer not null check (width > 0),
  height integer not null check (height > 0),
  page_count integer not null default 1 check (page_count > 0),
  sort_order integer not null check (sort_order >= 0),
  thumb_paths jsonb not null default '{}' check (jsonb_typeof(thumb_paths) = 'object'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (flyer_id, sort_order) deferrable initially immediate
);

create table if not exists public.ad_slots (
  id uuid primary key default gen_random_uuid(),
  slot_key text not null unique,
  kind text not null check (kind in ('adsense', 'sponsored')),
  position text not null check (position in ('after_categories', 'between_flyers', 'footer')),
  enabled boolean not null default false,
  options jsonb not null default '{}' check (jsonb_typeof(options) = 'object'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);

create table if not exists public.advertisers (
  id uuid primary key default gen_random_uuid(),
  name text not null check (btrim(name) <> ''),
  logo_url text,
  phone text,
  email text,
  contact_name text,
  website_url text,
  notes text,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);

create table if not exists public.ad_campaigns (
  id uuid primary key default gen_random_uuid(),
  advertiser_id uuid not null references public.advertisers(id) on delete restrict,
  slot_id uuid not null references public.ad_slots(id) on delete restrict,
  name text not null check (btrim(name) <> ''),
  mobile_banner_path text,
  desktop_banner_path text,
  destination_url text not null check (destination_url ~* '^https?://[^[:space:]]+$'),
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  contracted_value_cents integer not null default 0 check (contracted_value_cents >= 0),
  status text not null default 'draft' check (status in ('draft', 'active', 'paused', 'ended')),
  financial_status text not null default 'pending' check (financial_status in ('pending', 'paid', 'cancelled')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  check (ends_at >= starts_at)
);

create table if not exists public.subscriptions (
  id uuid primary key default gen_random_uuid(),
  supermarket_id uuid not null references public.supermarkets(id) on delete restrict,
  plan_id uuid not null references public.plans(id) on delete restrict,
  starts_at timestamptz not null,
  ends_at timestamptz,
  status text not null default 'pending' check (status in ('pending', 'active', 'ended', 'cancelled')),
  approved_at timestamptz,
  approved_by uuid references auth.users(id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  check (ends_at >= starts_at),
  check (status <> 'active' or (approved_at is not null and approved_by is not null))
);

create table if not exists public.financial_records (
  id uuid primary key default gen_random_uuid(),
  supermarket_id uuid references public.supermarkets(id) on delete restrict,
  advertiser_id uuid references public.advertisers(id) on delete restrict,
  subscription_id uuid references public.subscriptions(id) on delete restrict,
  campaign_id uuid references public.ad_campaigns(id) on delete restrict,
  value_cents integer not null check (value_cents > 0),
  due_on date not null,
  received_on date,
  payment_method text,
  status text not null default 'pending' check (status in ('pending', 'paid', 'cancelled')),
  notes text,
  receipt_path text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  check (num_nonnulls(supermarket_id, advertiser_id, subscription_id, campaign_id) >= 1),
  check (status <> 'paid' or received_on is not null)
);

create table if not exists public.page_views (
  id uuid primary key default gen_random_uuid(),
  city_id uuid references public.cities(id) on delete restrict,
  path text not null,
  source text,
  referrer text,
  dedup_key text not null unique,
  created_at timestamptz not null default now()
);

create table if not exists public.flyer_views (
  id uuid primary key default gen_random_uuid(),
  flyer_id uuid references public.flyers(id) on delete set null,
  city_id uuid not null references public.cities(id) on delete restrict,
  flyer_title text not null,
  supermarket_name text not null,
  source text,
  dedup_key text not null unique,
  created_at timestamptz not null default now()
);

create table if not exists public.ad_clicks (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid not null references public.ad_campaigns(id) on delete restrict,
  source text,
  dedup_key text not null unique,
  created_at timestamptz not null default now()
);

create table if not exists public.admin_logs (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid,
  action text not null,
  entity_table text not null,
  entity_id uuid,
  before_data jsonb,
  after_data jsonb,
  created_at timestamptz not null default now()
);

create table if not exists public.site_settings (
  id uuid primary key default gen_random_uuid(),
  setting_key text not null unique,
  value jsonb not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.daily_stats (
  id uuid primary key default gen_random_uuid(),
  stat_date date not null,
  event_type text not null check (event_type in ('page_view', 'flyer_view', 'ad_click')),
  dimension_key text not null default '',
  city_id uuid references public.cities(id) on delete restrict,
  entity_id uuid,
  entity_label text,
  supermarket_name text,
  total bigint not null default 0 check (total >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (stat_date, event_type, dimension_key)
);

create table if not exists public.flyer_tombstones (
  id uuid primary key default gen_random_uuid(),
  city_id uuid not null references public.cities(id) on delete restrict,
  supermarket_id uuid not null,
  slug text not null,
  title text not null,
  removed_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  foreign key (supermarket_id, city_id) references public.supermarkets(id, city_id) on delete restrict,
  unique (city_id, slug)
);

create table if not exists public.ai_providers (
  id uuid primary key default gen_random_uuid(),
  priority smallint not null check (priority between 1 and 3),
  provider text not null check (provider in ('gemini', 'groq', 'openrouter', 'mistral', 'custom_openai')),
  model text,
  base_url text,
  vault_secret_id uuid,
  key_last4 char(4),
  active boolean not null default false,
  daily_limit integer check (daily_limit > 0),
  status text not null default 'unconfigured' check (
    status in ('unconfigured', 'ok', 'invalid_key', 'quota_exhausted', 'no_vision', 'error')
  ),
  paused_until timestamptz,
  last_used_at timestamptz,
  usage_date date,
  usage_count integer not null default 0 check (usage_count >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (priority) deferrable initially immediate,
  check (not active or (model is not null and vault_secret_id is not null)),
  check (base_url is null or (provider = 'custom_openai' and base_url ~ '^https://'))
);

create or replace function app_private.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;
revoke all on function app_private.set_updated_at() from public, anon, authenticated;

do $$
declare
  table_name text;
begin
  foreach table_name in array array[
    'admin_users', 'cities', 'categories', 'plans', 'supermarkets', 'flyers',
    'flyer_files', 'ad_slots', 'advertisers', 'ad_campaigns', 'subscriptions',
    'financial_records', 'site_settings', 'daily_stats', 'ai_providers'
  ] loop
    execute format('create or replace trigger set_updated_at before update on public.%I
      for each row execute function app_private.set_updated_at()', table_name);
  end loop;
end;
$$;

create index if not exists supermarkets_search_trgm_idx on public.supermarkets
  using gin (search_name extensions.gin_trgm_ops);
create index if not exists supermarkets_category_idx on public.supermarkets (category_id);
create index if not exists flyers_city_status_validity_idx on public.flyers (city_id, status, valid_until);
create index if not exists flyers_supermarket_idx on public.flyers (supermarket_id, city_id);
create index if not exists flyers_purge_validity_idx on public.flyers (valid_until) where valid_until is not null;
create index if not exists ad_campaigns_active_dates_idx on public.ad_campaigns (status, starts_at, ends_at);
create index if not exists financial_records_due_idx on public.financial_records (status, due_on);
create index if not exists subscriptions_supermarket_idx on public.subscriptions (supermarket_id);
create index if not exists page_views_created_idx on public.page_views (created_at);
create index if not exists flyer_views_created_idx on public.flyer_views (created_at);
create index if not exists flyer_views_flyer_idx on public.flyer_views (flyer_id);
create index if not exists ad_clicks_created_idx on public.ad_clicks (created_at);
create index if not exists admin_logs_created_idx on public.admin_logs (created_at desc);

