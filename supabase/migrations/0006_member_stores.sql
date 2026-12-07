-- BCBase: lojas a que cada utilizador da equipa tem acesso.
-- stores = null: todas as lojas (incluindo as que forem criadas depois).
-- A base de dados só devolve e só aceita os dados dessas lojas.

alter table team_members add column if not exists stores text[];
grant select (stores), insert (stores), update (stores) on team_members to authenticated;

-- A loja de uma chave da app: "fv.v2.s.<loja>.…" é de <loja>; as outras "fv.v2.…" são da loja "main",
-- menos as chaves partilhadas por todas as lojas.
create or replace function public.store_of_key(k text)
returns text
language sql
immutable
as $$
  select case
    when k like 'fv.v2.s.%' then split_part(k, '.', 4)
    when k not like 'fv.v2.%' then null
    when k in ('fv.v2.stores', 'fv.v2.activeStore', 'fv.v2.companies', 'fv.v2.competitors', 'fv.v2.brands.companies',
               'fv.v2.brands.stores', 'fv.v2.tasks', 'fv.v2.team', 'fv.v2.workhours', 'fv.v2.research') then null
    else 'main'
  end
$$;

-- Lojas da pessoa com sessão: null = todas (dono, ou utilizador sem restrição).
create or replace function public.my_stores()
returns text[]
language sql
stable
security definer
set search_path = public
as $$
  select stores from team_members where member_id = auth.uid() and active
$$;

create or replace function public.can_use_key(k text)
returns boolean
language sql
stable
as $$
  select public.my_stores() is null or public.store_of_key(k) is null or public.store_of_key(k) = any(public.my_stores())
$$;

-- Quem só vê algumas lojas não pode mudar a lista de lojas (apagaria as que não vê).
create or replace function public.can_write_key(k text)
returns boolean
language sql
stable
as $$
  select public.can_use_key(k) and (public.my_stores() is null or k <> 'fv.v2.stores')
$$;

alter policy "ler os dados da conta" on user_data
  using (user_id = public.workspace_of(auth.uid()) and public.can_use_key(key));
alter policy "criar dados da conta" on user_data
  with check (user_id = public.workspace_of(auth.uid()) and public.can_write_key(key));
alter policy "alterar dados da conta" on user_data
  using (user_id = public.workspace_of(auth.uid()) and public.can_write_key(key))
  with check (user_id = public.workspace_of(auth.uid()) and public.can_write_key(key));
alter policy "apagar dados da conta" on user_data
  using (user_id = public.workspace_of(auth.uid()) and public.can_write_key(key));
