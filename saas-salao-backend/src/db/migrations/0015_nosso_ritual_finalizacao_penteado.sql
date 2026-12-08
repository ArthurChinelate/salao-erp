-- Data for one tenant: Nosso Ritual's FINALIZAÇÃO and PENTEADO serviços,
-- from the salão's own price list. A migration (not the seed) because it's
-- the path that reaches production: Render runs migrations on every boot.
--
-- nome_consulta is the price list's name (with the size number the team
-- uses), nome_mostra drops the number and puts the size in parentheses.
-- Durations weren't on the list, so they're estimates the gestor can edit.
-- No profissionais are linked: until the gestor picks who does each serviço
-- in Configurações, it isn't offered for online booking.
--
-- Does nothing if the salão doesn't exist (e.g. local dev), and skips any
-- serviço whose nome_consulta the salão already has, so it can't duplicate.
DO $$
DECLARE
  sid integer;
BEGIN
  SELECT id INTO sid FROM saloes WHERE slug = 'nosso-ritual';
  IF sid IS NULL THEN
    RETURN;
  END IF;

  -- servicos has FORCE RLS (same pattern as 0008/0012/0014).
  PERFORM set_config('app.current_tenant_id', sid::text, true);

  INSERT INTO servicos (salao_id, nome_consulta, nome_mostra, categoria, duracao_minutos, valor)
  SELECT sid, n.consulta, n.mostra, n.categoria, n.duracao, n.valor
  FROM (VALUES
    ('Escova Modelada 1 Curto',               'Escova Modelada (Curto)',               'FINALIZAÇÃO',  45,  65.00),
    ('Escova Modelada 2 Médio',               'Escova Modelada (Médio)',               'FINALIZAÇÃO',  60,  75.00),
    ('Escova Modelada 3 Longo',               'Escova Modelada (Longo)',               'FINALIZAÇÃO',  75,  85.00),
    ('Escova Modelada 4 Extra Longo',         'Escova Modelada (Extra Longo)',         'FINALIZAÇÃO',  90,  95.00),
    ('Escova Extensão Capilar 1 Curto',       'Escova Extensão Capilar (Curto)',       'FINALIZAÇÃO',  60,  95.00),
    ('Escova Extensão Capilar 2 Médio',       'Escova Extensão Capilar (Médio)',       'FINALIZAÇÃO',  75, 105.00),
    ('Escova Extensão Capilar 3 Longo',       'Escova Extensão Capilar (Longo)',       'FINALIZAÇÃO',  90, 115.00),
    ('Escova Extensão Capilar 4 Extra Longo', 'Escova Extensão Capilar (Extra Longo)', 'FINALIZAÇÃO', 105, 125.00),
    ('Prancha 1 Curto',                       'Prancha (Curto)',                       'FINALIZAÇÃO',  30,  55.00),
    ('Prancha 2 Médio',                       'Prancha (Médio)',                       'FINALIZAÇÃO',  40,  60.00),
    ('Prancha 3 Longo',                       'Prancha (Longo)',                       'FINALIZAÇÃO',  50,  65.00),
    ('Prancha 4 Extra Longo',                 'Prancha (Extra Longo)',                 'FINALIZAÇÃO',  60,  70.00),
    ('Babyliss 1 Curto',                      'Babyliss (Curto)',                      'FINALIZAÇÃO',  45,  60.00),
    ('Babyliss 2 Médio',                      'Babyliss (Médio)',                      'FINALIZAÇÃO',  60,  65.00),
    ('Babyliss 3 Longo',                      'Babyliss (Longo)',                      'FINALIZAÇÃO',  75,  70.00),
    ('Babyliss 4 Extra Longo',                'Babyliss (Extra Longo)',                'FINALIZAÇÃO',  90,  75.00),
    ('Penteado',                              'Penteado',                              'PENTEADO',     60, 130.00),
    ('Penteado Festa',                        'Penteado Festa',                        'PENTEADO',     90, 160.00),
    ('Penteado Noiva',                        'Penteado Noiva',                        'PENTEADO',    120, 290.00),
    ('Trança',                                'Trança',                                'PENTEADO',     60, 130.00)
  ) AS n (consulta, mostra, categoria, duracao, valor)
  WHERE NOT EXISTS (
    SELECT 1 FROM servicos s
    WHERE s.nome_consulta = n.consulta AND s.removido_em IS NULL
  );
END $$;
