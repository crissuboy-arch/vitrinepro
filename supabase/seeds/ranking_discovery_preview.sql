-- ============================================================================
-- ATENÇÃO — NUNCA APLICAR À PRODUÇÃO
-- ============================================================================
-- Este ficheiro é SÓ para prévia local da funcionalidade Ranking & Discovery
-- (Frente C). TODOS os dados abaixo são FICTÍCIOS: nomes, descrições, URLs,
-- cidades e votos inventados para demonstração. Não correspondem a projetos,
-- pessoas ou empresas reais.
--
-- NÃO aplicar a nenhuma base de produção nem de staging com dados reais.
-- Uso previsto: base local de desenvolvimento, depois de aplicada a
-- migration 20261130000031_ranking_discovery.sql.
-- Idempotente: pode ser corrido mais do que uma vez (ON CONFLICT DO NOTHING).
-- ============================================================================

-- Semana de exemplo (segunda 2026-11-30 a domingo 2026-12-06), aberta.
INSERT INTO ranking_weeks (id, week_start, week_end, status)
VALUES ('11111111-1111-1111-1111-111111111111', '2026-11-30', '2026-12-06', 'open')
ON CONFLICT (week_start) DO NOTHING;

-- 6 projetos digitais fictícios (nomes claramente inventados).
INSERT INTO ranking_projects
  (id, business_id, title, description, url, image_url, category, city, country, submitted_by, status, origin, created_at)
VALUES
  ('22222222-2222-2222-2222-222222222221', NULL, 'Exemplo Digital — Cesto de Vime Artesanal',
   'Projeto fictício de exemplo: cestos de vime feitos à mão por artesãos imaginários.',
   'https://exemplo.invalid/cesto-vime', NULL, 'Artesanato', 'Exemplolândia', 'Portugal',
   '33333333-3333-3333-3333-333333333331', 'approved', 'submission', '2026-11-30 09:00:00+00'),
  ('22222222-2222-2222-2222-222222222222', NULL, 'Exemplo Digital — Sabão da Serra Inventada',
   'Projeto fictício de exemplo: sabonetes artesanais com cheiro a serra que não existe.',
   'https://exemplo.invalid/sabao-serra', NULL, 'Beleza', 'Exemplolândia', 'Portugal',
   '33333333-3333-3333-3333-333333333332', 'approved', 'submission', '2026-11-30 09:15:00+00'),
  ('22222222-2222-2222-2222-222222222223', NULL, 'Exemplo Digital — Pão do Forno Fictício',
   'Projeto fictício de exemplo: padaria imaginária com pão de fermentação lenta.',
   'https://exemplo.invalid/pao-forno', NULL, 'Alimentação', 'Exemplolândia', 'Portugal',
   '33333333-3333-3333-3333-333333333333', 'approved', 'submission', '2026-11-30 09:30:00+00'),
  ('22222222-2222-2222-2222-222222222224', NULL, 'Exemplo Digital — Bicicletas de Papelão',
   'Projeto fictício de exemplo: bicicletas urbanas feitas de materiais reciclados imaginários.',
   'https://exemplo.invalid/bicicletas-papelao', NULL, 'Desporto', 'Exemplolândia', 'Portugal',
   '33333333-3333-3333-3333-333333333334', 'approved', 'prospection', '2026-11-30 10:00:00+00'),
  ('22222222-2222-2222-2222-222222222225', NULL, 'Exemplo Digital — Flores de Plástico Reciclado',
   'Projeto fictício de exemplo: arranjos florais decorativos feitos de plástico reciclado.',
   'https://exemplo.invalid/flores-recicladas', NULL, 'Casa e Jardim', 'Exemplolândia', 'Portugal',
   '33333333-3333-3333-3333-333333333335', 'pending', 'submission', '2026-12-01 11:00:00+00'),
  ('22222222-2222-2222-2222-222222222226', NULL, 'Exemplo Digital — Aulas de Gaita Imaginária',
   'Projeto fictício de exemplo: escola online de gaita-de-foles para principiantes.',
   'https://exemplo.invalid/gaita-imaginaria', NULL, 'Educação', 'Exemplolândia', 'Portugal',
   '33333333-3333-3333-3333-333333333336', 'pending', 'submission', '2026-12-01 12:00:00+00')
ON CONFLICT (id) DO NOTHING;

-- Contactos fictícios dos responsáveis (PII inventada — nunca usar dados reais aqui).
INSERT INTO ranking_project_contacts (project_id, contact_name, contact_email, contact_phone)
VALUES
  ('22222222-2222-2222-2222-222222222221', 'Exemplo Responsável Um', 'exemplo-um@exemplo.invalid', '+351 900 000 001'),
  ('22222222-2222-2222-2222-222222222222', 'Exemplo Responsável Dois', 'exemplo-dois@exemplo.invalid', '+351 900 000 002'),
  ('22222222-2222-2222-2222-222222222223', 'Exemplo Responsável Três', 'exemplo-tres@exemplo.invalid', NULL),
  ('22222222-2222-2222-2222-222222222224', 'Exemplo Responsável Quatro', 'exemplo-quatro@exemplo.invalid', '+351 900 000 004'),
  ('22222222-2222-2222-2222-222222222225', 'Exemplo Responsável Cinco', 'exemplo-cinco@exemplo.invalid', NULL),
  ('22222222-2222-2222-2222-222222222226', 'Exemplo Responsável Seis', 'exemplo-seis@exemplo.invalid', NULL)
ON CONFLICT (project_id) DO NOTHING;

-- Votos fictícios na semana de exemplo (utilizadores fictícios).
-- Distribuição: projeto 1 = 5 votos, projeto 2 = 3, projeto 3 = 2, projeto 4 = 1.
INSERT INTO ranking_votes (week_id, project_id, business_id, user_id, created_at)
SELECT '11111111-1111-1111-1111-111111111111', p.project_id, NULL, p.user_id, p.voted_at
FROM (VALUES
  ('22222222-2222-2222-2222-222222222221', '33333333-3333-3333-3333-333333333331', '2026-11-30 10:00:00+00'::timestamptz),
  ('22222222-2222-2222-2222-222222222221', '33333333-3333-3333-3333-333333333332', '2026-11-30 10:05:00+00'::timestamptz),
  ('22222222-2222-2222-2222-222222222221', '33333333-3333-3333-3333-333333333333', '2026-11-30 10:10:00+00'::timestamptz),
  ('22222222-2222-2222-2222-222222222221', '33333333-3333-3333-3333-333333333334', '2026-11-30 10:15:00+00'::timestamptz),
  ('22222222-2222-2222-2222-222222222221', '33333333-3333-3333-3333-333333333335', '2026-11-30 10:20:00+00'::timestamptz),
  ('22222222-2222-2222-2222-222222222222', '33333333-3333-3333-3333-333333333331', '2026-12-01 09:00:00+00'::timestamptz),
  ('22222222-2222-2222-2222-222222222222', '33333333-3333-3333-3333-333333333336', '2026-12-01 09:05:00+00'::timestamptz),
  ('22222222-2222-2222-2222-222222222222', '33333333-3333-3333-3333-333333333337', '2026-12-01 09:10:00+00'::timestamptz),
  ('22222222-2222-2222-2222-222222222223', '33333333-3333-3333-3333-333333333332', '2026-12-02 09:00:00+00'::timestamptz),
  ('22222222-2222-2222-2222-222222222223', '33333333-3333-3333-3333-333333333338', '2026-12-02 09:05:00+00'::timestamptz),
  ('22222222-2222-2222-2222-222222222224', '33333333-3333-3333-3333-333333333339', '2026-12-03 09:00:00+00'::timestamptz)
) AS p(project_id, user_id, voted_at)
ON CONFLICT DO NOTHING;

-- Auditoria fictícia correspondente (um registo por voto; ip_hash fictício).
INSERT INTO ranking_vote_audit (vote_id, user_id, week_id, project_id, business_id, ip_hash, user_agent, action, created_at)
SELECT v.id, v.user_id, v.week_id, v.project_id, NULL,
       'seed-exemplo-' || substr(v.user_id::text, 1, 8),
       'Seed de prévia (fictício)', 'cast', v.created_at
FROM ranking_votes v
WHERE v.week_id = '11111111-1111-1111-1111-111111111111';
