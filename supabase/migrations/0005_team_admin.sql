-- BCBase: administrador da equipa.
-- O dono pode marcar um utilizador como administrador: vê todas as secções (menos Aprovações)
-- e gere os outros utilizadores, mas nunca fica a saber que conta o criou.

alter table team_members add column if not exists admin boolean not null default false;

-- Quem cria um utilizador não envia o dono: fica sempre a conta de quem está a criar
-- (para o dono é ele próprio; para um administrador é a conta onde trabalha).
alter table team_members alter column owner_id set default public.workspace_of(auth.uid());

create or replace function public.is_team_admin(uid uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from team_members where member_id = uid and active and admin)
$$;

-- O administrador gere os utilizadores da mesma conta, mas não outros administradores nem a si próprio.
create policy "administrador vê a equipa" on team_members for select
  using (public.is_team_admin(auth.uid()) and owner_id = public.workspace_of(auth.uid()));
create policy "administrador cria utilizadores" on team_members for insert
  with check (public.is_team_admin(auth.uid()) and owner_id = public.workspace_of(auth.uid()) and not admin);
create policy "administrador muda utilizadores" on team_members for update
  using (public.is_team_admin(auth.uid()) and owner_id = public.workspace_of(auth.uid()) and not admin and member_id <> auth.uid())
  with check (owner_id = public.workspace_of(auth.uid()) and not admin);

-- A coluna owner_id nunca é lida pela app: assim nenhum utilizador vê que conta o criou.
revoke select, insert, update on team_members from authenticated, anon;
grant select (member_id, username, allowed, active, admin, created_at) on team_members to authenticated;
grant insert (member_id, username, allowed, admin) on team_members to authenticated;
grant update (allowed, active, admin) on team_members to authenticated;
