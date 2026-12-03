-- BCBase: utilizadores da equipa com acesso limitado.
-- Colar no SQL Editor do Supabase (depois de 0003) e carregar em Run.
--
-- Quem cria a conta na página de login é "dono". O dono cria utilizadores na secção
-- Utilizadores; esses utilizadores trabalham nos dados do dono, só nas secções permitidas.

create table if not exists team_members (
  member_id uuid primary key references auth.users(id) on delete cascade,
  owner_id uuid not null references auth.users(id) on delete cascade,
  username text not null,
  -- Secções a que o utilizador tem acesso (ex.: '/dashboard', '/profit-sheet').
  allowed text[] not null default '{}',
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create index if not exists team_members_owner_idx on team_members (owner_id);

alter table team_members enable row level security;
create policy "dono gere a equipa" on team_members for all
  using (owner_id = auth.uid()) with check (owner_id = auth.uid());
create policy "utilizador vê o seu acesso" on team_members for select
  using (member_id = auth.uid());

-- Conta cujos dados um utilizador usa: a do dono, se pertencer a uma equipa ativa; senão a própria.
create or replace function public.workspace_of(uid uuid)
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((select owner_id from team_members where member_id = uid and active), uid)
$$;

-- Os dados passam a ser lidos e gravados na conta do dono.
alter table user_data alter column user_id set default public.workspace_of(auth.uid());

drop policy if exists "ler os próprios dados" on user_data;
drop policy if exists "criar os próprios dados" on user_data;
drop policy if exists "alterar os próprios dados" on user_data;
drop policy if exists "apagar os próprios dados" on user_data;

create policy "ler os dados da conta" on user_data for select
  using (user_id = public.workspace_of(auth.uid()));
create policy "criar dados da conta" on user_data for insert
  with check (user_id = public.workspace_of(auth.uid()));
create policy "alterar dados da conta" on user_data for update
  using (user_id = public.workspace_of(auth.uid())) with check (user_id = public.workspace_of(auth.uid()));
create policy "apagar dados da conta" on user_data for delete
  using (user_id = public.workspace_of(auth.uid()));
