-- Data for one tenant, same approach as 0015: Nosso Ritual's COLORAÇÃO,
-- MECHAS, ALISAMENTO and MAQUIAGEM serviços from the salão's price list.
--
-- nome_consulta keeps the price-list name (spaces cleaned up), nome_mostra
-- drops the size number and puts the size in parentheses. Retoque de Raiz
-- keeps its 1M/2M, which is the root growth and not a size. Durations
-- weren't on the list, so they're estimates the gestor can edit. No
-- profissionais are linked: until the gestor picks who does each serviço,
-- it isn't offered for online booking.
--
-- Maquiagem Artística is priced "sob consulta" (0016): clients see that
-- instead of a price, and staff set the real price in the comanda.
--
-- Does nothing if the salão doesn't exist, and skips any serviço whose
-- nome_consulta the salão already has, so it can't duplicate.
DO $$
DECLARE
  sid integer;
BEGIN
  SELECT id INTO sid FROM saloes WHERE slug = 'nosso-ritual';
  IF sid IS NULL THEN
    RETURN;
  END IF;

  -- servicos has FORCE RLS (same pattern as 0008/0012/0014/0015).
  PERFORM set_config('app.current_tenant_id', sid::text, false);

  INSERT INTO servicos (salao_id, nome_consulta, nome_mostra, categoria, duracao_minutos, valor, sob_consulta)
  SELECT sid, n.consulta, n.mostra, n.categoria, n.duracao, n.valor, n.sob_consulta
  FROM (VALUES
    ('Coloração 1 Curto',                         'Coloração (Curto)',                         'COLORAÇÃO',    90, 300.00, false),
    ('Coloração 2 Médio',                         'Coloração (Médio)',                         'COLORAÇÃO',   105, 350.00, false),
    ('Coloração 3 Longo',                         'Coloração (Longo)',                         'COLORAÇÃO',   120, 400.00, false),
    ('Coloração 4 Extra Longo',                   'Coloração (Extra Longo)',                   'COLORAÇÃO',   150, 450.00, false),
    ('Correção de Cor 1 Curto',                   'Correção de Cor (Curto)',                   'COLORAÇÃO',   150, 400.00, false),
    ('Correção de Cor 2 Médio',                   'Correção de Cor (Médio)',                   'COLORAÇÃO',   180, 450.00, false),
    ('Correção de Cor 3 Longo',                   'Correção de Cor (Longo)',                   'COLORAÇÃO',   210, 500.00, false),
    ('Correção de Cor 4 Extra Longo',             'Correção de Cor (Extra Longo)',             'COLORAÇÃO',   240, 550.00, false),
    ('Mudança de Cor 1 Curto',                    'Mudança de Cor (Curto)',                    'COLORAÇÃO',   180, 450.00, false),
    ('Mudança de Cor 2 Médio',                    'Mudança de Cor (Médio)',                    'COLORAÇÃO',   210, 500.00, false),
    ('Mudança de Cor 3 Longo',                    'Mudança de Cor (Longo)',                    'COLORAÇÃO',   240, 550.00, false),
    ('Mudança de Cor 4 Extra Longo',              'Mudança de Cor (Extra Longo)',              'COLORAÇÃO',   270, 600.00, false),
    ('Retoque de Raiz 1M',                        'Retoque de Raiz 1M',                        'COLORAÇÃO',    90, 160.00, false),
    ('Retoque de Raiz 2M',                        'Retoque de Raiz 2M',                        'COLORAÇÃO',   105, 180.00, false),
    ('Retoque de Raiz 1M + Revitalização de Cor', 'Retoque de Raiz 1M + Revitalização de Cor', 'COLORAÇÃO',   120, 200.00, false),
    ('Retoque de Raiz 2M + Revitalização de Cor', 'Retoque de Raiz 2M + Revitalização de Cor', 'COLORAÇÃO',   135, 250.00, false),
    ('Tonalização 1 Curto',                       'Tonalização (Curto)',                       'COLORAÇÃO',    60, 250.00, false),
    ('Tonalização 2 Médio',                       'Tonalização (Médio)',                       'COLORAÇÃO',    75, 300.00, false),
    ('Tonalização 3 Longo',                       'Tonalização (Longo)',                       'COLORAÇÃO',    90, 350.00, false),
    ('Tonalização 4 Extra Longo',                 'Tonalização (Extra Longo)',                 'COLORAÇÃO',   105, 400.00, false),
    ('Contorno 1 Curto',                          'Contorno (Curto)',                          'MECHAS',      120, 300.00, false),
    ('Contorno 2 Médio',                          'Contorno (Médio)',                          'MECHAS',      150, 350.00, false),
    ('Contorno 3 Longo',                          'Contorno (Longo)',                          'MECHAS',      180, 400.00, false),
    ('Contorno 4 Extra Longo',                    'Contorno (Extra Longo)',                    'MECHAS',      210, 450.00, false),
    ('Iluminado 1 Curto',                         'Iluminado (Curto)',                         'MECHAS',      150, 350.00, false),
    ('Iluminado 2 Médio',                         'Iluminado (Médio)',                         'MECHAS',      180, 400.00, false),
    ('Iluminado 3 Longo',                         'Iluminado (Longo)',                         'MECHAS',      210, 450.00, false),
    ('Iluminado 4 Extra Longo',                   'Iluminado (Extra Longo)',                   'MECHAS',      240, 500.00, false),
    ('Mechas 1 Curto',                            'Mechas (Curto)',                            'MECHAS',      180, 400.00, false),
    ('Mechas 2 Médio',                            'Mechas (Médio)',                            'MECHAS',      210, 450.00, false),
    ('Mechas 3 Longo',                            'Mechas (Longo)',                            'MECHAS',      240, 500.00, false),
    ('Mechas 4 Extra Longo',                      'Mechas (Extra Longo)',                      'MECHAS',      270, 550.00, false),
    ('Mechas + Esfumado Raíz 1 Curto',            'Mechas + Esfumado Raíz (Curto)',            'MECHAS',      210, 550.00, false),
    ('Mechas + Esfumado Raíz 2 Médio',            'Mechas + Esfumado Raíz (Médio)',            'MECHAS',      240, 600.00, false),
    ('Mechas + Esfumado Raíz 3 Longo',            'Mechas + Esfumado Raíz (Longo)',            'MECHAS',      270, 650.00, false),
    ('Mechas + Esfumado Raíz 4 Extra Longo',      'Mechas + Esfumado Raíz (Extra Longo)',      'MECHAS',      300, 700.00, false),
    ('Mechas + Abertura de fundo 1 Curto',        'Mechas + Abertura de fundo (Curto)',        'MECHAS',      240, 800.00, false),
    ('Mechas + Abertura de fundo 2 Médio',        'Mechas + Abertura de fundo (Médio)',        'MECHAS',      270, 850.00, false),
    ('Mechas + Abertura de fundo 3 Longo',        'Mechas + Abertura de fundo (Longo)',        'MECHAS',      300, 900.00, false),
    ('Mechas + Abertura de fundo 4 Extra Longo',  'Mechas + Abertura de fundo (Extra Longo)',  'MECHAS',      330, 950.00, false),
    ('Antifrizz 1 Curto',                         'Antifrizz (Curto)',                         'ALISAMENTO',  120, 250.00, false),
    ('Antifrizz 2 Médio',                         'Antifrizz (Médio)',                         'ALISAMENTO',  150, 300.00, false),
    ('Antifrizz 3 Longo',                         'Antifrizz (Longo)',                         'ALISAMENTO',  180, 350.00, false),
    ('Antifrizz 4 Extra Longo',                   'Antifrizz (Extra Longo)',                   'ALISAMENTO',  210, 400.00, false),
    ('Redução de Volume 1 Curto',                 'Redução de Volume (Curto)',                 'ALISAMENTO',  120, 300.00, false),
    ('Redução de Volume 2 Médio',                 'Redução de Volume (Médio)',                 'ALISAMENTO',  150, 350.00, false),
    ('Redução de Volume 3 Longo',                 'Redução de Volume (Longo)',                 'ALISAMENTO',  180, 400.00, false),
    ('Redução de Volume 4 Extra Longo',           'Redução de Volume (Extra Longo)',           'ALISAMENTO',  210, 450.00, false),
    ('Alisamento 1 Curto',                        'Alisamento (Curto)',                        'ALISAMENTO',  150, 400.00, false),
    ('Alisamento 2 Médio',                        'Alisamento (Médio)',                        'ALISAMENTO',  180, 450.00, false),
    ('Alisamento 3 Longo',                        'Alisamento (Longo)',                        'ALISAMENTO',  210, 550.00, false),
    ('Alisamento 4 Extra Longo',                  'Alisamento (Extra Longo)',                  'ALISAMENTO',  240, 600.00, false),
    ('Maquiagem Express',                         'Maquiagem Express',                         'MAQUIAGEM',    45, 120.00, false),
    ('Maquiagem Festa com Cílios',                'Maquiagem Festa com Cílios',                'MAQUIAGEM',    60, 140.00, false),
    ('Maquiagem da Noiva',                        'Maquiagem da Noiva',                        'MAQUIAGEM',    90, 330.00, false),
    ('Maquiagem Artística',                       'Maquiagem Artística',                       'MAQUIAGEM',    90,   0.00, true)
  ) AS n (consulta, mostra, categoria, duracao, valor, sob_consulta)
  WHERE NOT EXISTS (
    SELECT 1 FROM servicos s
    WHERE s.nome_consulta = n.consulta AND s.removido_em IS NULL
  );
END $$;
