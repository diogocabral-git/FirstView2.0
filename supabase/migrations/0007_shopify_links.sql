-- Ligação só de leitura à Shopify, por loja da plataforma.
-- As credenciais ficam encriptadas e só o servidor (service role) lhes chega:
-- nenhum utilizador as consegue ler a partir do browser.

create table if not exists public.shopify_links (
  owner_id uuid not null references auth.users (id) on delete cascade, -- conta (workspace)
  store_id text not null,            -- id da loja na plataforma ("main" = a primeira)
  shop_domain text not null,         -- loja.myshopify.com
  client_id text,                    -- app do Dev Dashboard (null = token de admin antigo)
  secret_enc text not null,          -- client secret ou token, encriptado (AES-GCM)
  token_enc text,                    -- token temporário (24 h), encriptado
  token_expires_at timestamptz,
  refresh_enc text,                  -- refresh token (autorização por link), encriptado
  refresh_expires_at timestamptz,
  currency text,
  timezone text,
  last_synced_at timestamptz,
  last_error text,
  auth_mode text not null default 'credentials', -- credentials (client credentials) | oauth (autorização por link) | token
  pending boolean not null default false,        -- à espera da autorização na Shopify
  created_at timestamptz not null default now(),
  primary key (owner_id, store_id)
);

alter table public.shopify_links enable row level security;
revoke all on public.shopify_links from anon, authenticated;
