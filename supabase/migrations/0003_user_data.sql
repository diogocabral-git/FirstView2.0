-- FirstView: contas de utilizador e dados de cada utilizador.
-- Colar no SQL Editor do Supabase (depois de 0001 e 0002) e carregar em Run.

-- Nome de utilizador de cada conta (o login é feito com nome de utilizador + password).
create table if not exists profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  username text not null unique check (username ~ '^[a-z0-9._-]{3,30}$'),
  created_at timestamptz not null default now()
);

alter table profiles enable row level security;
create policy "ver o próprio perfil" on profiles for select using (user_id = auth.uid());
create policy "criar o próprio perfil" on profiles for insert with check (user_id = auth.uid());

-- Dados da app de cada utilizador (Profit Sheet, despesas, reports, lojas, tarefas…).
-- Cada linha é uma chave da app com o seu valor em JSON. Cada pessoa só vê as suas.
create table if not exists user_data (
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  key text not null,
  value jsonb not null,
  updated_at timestamptz not null default now(),
  primary key (user_id, key)
);

alter table user_data enable row level security;
create policy "ler os próprios dados" on user_data for select using (user_id = auth.uid());
create policy "criar os próprios dados" on user_data for insert with check (user_id = auth.uid());
create policy "alterar os próprios dados" on user_data for update using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "apagar os próprios dados" on user_data for delete using (user_id = auth.uid());
