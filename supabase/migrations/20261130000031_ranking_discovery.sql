-- ════════════════════════════════════════════════════════════════════
-- Ranking & Discovery — Frente A: Base de dados
-- Tabelas:
--   · ranking_projects        — projetos submetidos ao ranking semanal
--                               (ou prospetados; ver `origin`).
--   · ranking_project_contacts — PII dos contactos, tabela SEPARADA
--                               (como quote_request_contacts): NUNCA
--                               expor em API pública. Só service role.
--   · ranking_weeks           — semanas de votação (segunda a domingo,
--                               Europe/Lisbon; ver lib/ranking-week.ts).
--   · ranking_votes           — 1 voto por utilizador POR projeto/negócio
--                               POR semana, garantido ao nível da BD
--                               (CHECK XOR + UNIQUE por alvo).
--   · ranking_vote_audit      — auditoria de votos (hash do IP, NUNCA
--                               o IP em claro).
--
-- Segurança (Modelo B — igual às tabelas de PII do repo):
--   · RLS ativa nas 5 tabelas, com ZERO policies.
--   · Todo o acesso passa pelas rotas API do servidor (service role),
--     com validação, rate-limit e verificação de sessão.
--
-- Migration ADITIVA: não altera tabelas nem dados existentes.
-- Aplicação MANUAL no Supabase (SQL Editor) — nunca automática.
-- ════════════════════════════════════════════════════════════════════

-- ── 1. Projetos submetidos ao ranking ───────────────────────────────
create table if not exists public.ranking_projects (
  id uuid primary key default gen_random_uuid(),
  -- Montra existente reutilizada quando o projeto já é um negócio;
  -- null quando é um projeto externo (sem montra).
  business_id uuid references public.businesses (id) on delete set null,
  title text not null,
  description text not null default '',
  url text,
  image_url text,
  -- Slug de categories (ex.: 'beleza', 'restauracao').
  category text,
  city text,
  country text default 'Portugal',
  submitted_by uuid not null,
  status text not null default 'pending',
  rejection_reason text,
  origin text not null default 'submission',
  -- Fonte da prospeção (só interno, nunca público).
  -- Preparação futura (Garimpo): sem recolhas nesta fase.
  prospection_source text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  approved_at timestamptz,
  approved_by uuid
);

create index if not exists ranking_projects_status_created_idx
  on public.ranking_projects (status, created_at desc);

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'ranking_projects_status_check'
  ) then
    alter table public.ranking_projects
      add constraint ranking_projects_status_check
      check (status in ('pending', 'approved', 'rejected'));
  end if;
end $$;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'ranking_projects_origin_check'
  ) then
    alter table public.ranking_projects
      add constraint ranking_projects_origin_check
      check (origin in ('submission', 'prospection'));
  end if;
end $$;

-- ── 2. Contactos dos projetos (PII — tabela isolada) ───────────────
create table if not exists public.ranking_project_contacts (
  project_id uuid primary key
    references public.ranking_projects (id) on delete cascade,
  contact_name text,
  contact_email text,
  contact_phone text,
  created_at timestamptz not null default now()
);

-- ── 3. Semanas de votação ───────────────────────────────────────────
create table if not exists public.ranking_weeks (
  id uuid primary key default gen_random_uuid(),
  -- Segunda-feira da semana (Europe/Lisbon). Uma linha por semana.
  week_start date not null unique,
  -- Domingo da mesma semana (week_start + 6 dias).
  week_end date not null,
  status text not null default 'open',
  created_at timestamptz not null default now()
);

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'ranking_weeks_status_check'
  ) then
    alter table public.ranking_weeks
      add constraint ranking_weeks_status_check
      check (status in ('open', 'closed'));
  end if;
end $$;

-- ── 4. Votos ────────────────────────────────────────────────────────
create table if not exists public.ranking_votes (
  id uuid primary key default gen_random_uuid(),
  week_id uuid not null
    references public.ranking_weeks (id),
  -- Exatamente UM dos dois alvos (CHECK XOR abaixo).
  project_id uuid
    references public.ranking_projects (id) on delete cascade,
  business_id uuid
    references public.businesses (id) on delete cascade,
  user_id uuid not null,
  created_at timestamptz not null default now()
);

create index if not exists ranking_votes_week_project_idx
  on public.ranking_votes (week_id, project_id);
create index if not exists ranking_votes_week_business_idx
  on public.ranking_votes (week_id, business_id);

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'ranking_votes_exactly_one_target_check'
  ) then
    alter table public.ranking_votes
      add constraint ranking_votes_exactly_one_target_check
      check ((project_id is not null) <> (business_id is not null));
  end if;
end $$;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'ranking_votes_week_project_user_key'
  ) then
    alter table public.ranking_votes
      add constraint ranking_votes_week_project_user_key
      unique (week_id, project_id, user_id);
  end if;
end $$;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'ranking_votes_week_business_user_key'
  ) then
    alter table public.ranking_votes
      add constraint ranking_votes_week_business_user_key
      unique (week_id, business_id, user_id);
  end if;
end $$;

-- ── 5. Auditoria de votos ───────────────────────────────────────────
create table if not exists public.ranking_vote_audit (
  id uuid primary key default gen_random_uuid(),
  vote_id uuid,
  user_id uuid,
  week_id uuid,
  project_id uuid,
  business_id uuid,
  -- Hash SHA-256 (hex) do IP. O IP em claro NUNCA é guardado.
  ip_hash text,
  user_agent text,
  action text,
  created_at timestamptz not null default now()
);

create index if not exists ranking_vote_audit_week_created_idx
  on public.ranking_vote_audit (week_id, created_at desc);

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'ranking_vote_audit_action_check'
  ) then
    alter table public.ranking_vote_audit
      add constraint ranking_vote_audit_action_check
      check (action in ('cast', 'rejected_duplicate', 'rejected_closed', 'revoked'));
  end if;
end $$;

-- ── 6. RLS (Modelo B — ZERO policies) ───────────────────────────────
-- Acesso exclusivamente via service role nas rotas API do servidor.
-- Nenhuma destas tabelas é legível/escrevível diretamente pelo cliente.
alter table public.ranking_projects enable row level security;
alter table public.ranking_project_contacts enable row level security;
alter table public.ranking_weeks enable row level security;
alter table public.ranking_votes enable row level security;
alter table public.ranking_vote_audit enable row level security;

-- ── VERIFICATION (correr manualmente no SQL Editor, depois de aplicar)
-- -- Tabelas criadas:
-- -- select table_name from information_schema.tables
-- --  where table_schema = 'public'
-- --    and table_name like 'ranking\_%';
-- -- RLS ativa nas 5 tabelas:
-- -- select tablename, rowsecurity from pg_tables
-- --  where schemaname = 'public' and tablename like 'ranking\_%';
-- -- ZERO policies (Modelo B):
-- -- select count(*) from pg_policies
-- --  where schemaname = 'public' and tablename like 'ranking\_%';
-- -- Constraints do XOR + unicidade dos votos:
-- -- select conname, pg_get_constraintdef(oid)
-- --   from pg_constraint
-- --  where conrelid in (
-- --    'public.ranking_votes'::regclass,
-- --    'public.ranking_projects'::regclass,
-- --    'public.ranking_weeks'::regclass,
-- --    'public.ranking_vote_audit'::regclass
-- --  );
