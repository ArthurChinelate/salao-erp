import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../services/api';
import { DashboardData } from './types';
import { formatBRL, formatEsperaDesde, formatHora, formatProximidade } from '../../utils/format';

const COR_CRITICAL = '#d03b3b';
const COR_WARNING = '#fab219';

interface Props {
  dados: DashboardData['atencaoAgora'];
  onAtualizado: () => void;
}

export default function AtencaoAgora({ dados, onAtualizado }: Props) {
  const [resolvendoId, setResolvendoId] = useState<number | null>(null);

  const resolverAtraso = (alertaId: number) => {
    setResolvendoId(alertaId);
    api
      .put(`/alertas/${alertaId}/resolver`)
      .then(onAtualizado)
      .finally(() => setResolvendoId(null));
  };

  const sobreposicoesOcultas = dados.sobreposicoes.total - dados.sobreposicoes.itens.length;

  const nada =
    dados.sobreposicoes.total === 0 &&
    dados.atrasosProfissionais.length === 0 &&
    dados.reclamacoes.length === 0 &&
    !dados.pixMaisAntigoEm &&
    dados.fechamentosPendentes === 0 &&
    dados.comissoesPendentes.total === 0 &&
    dados.produtosEstoqueBaixo.length === 0;

  return (
    <div className="rounded-lg bg-white p-5 shadow-sm">
      <h2 className="text-sm font-medium text-slate-600">Atenção agora</h2>

      {nada && <p className="mt-3 text-sm text-slate-400">Nenhuma pendência no momento.</p>}

      <ul className="mt-3 space-y-3">
        {dados.sobreposicoes.itens.map((s) => {
          const [a, b] = s.agendamentos;
          return (
            <li key={`${a.id}-${b.id}`} className="flex items-start gap-2 text-sm">
              <span className="mt-1 h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: COR_CRITICAL }} />
              <span className="text-slate-700">
                Sobreposição na agenda de <span className="font-medium">{s.profissionalNome}</span>{' '}
                <span className="text-slate-500">
                  — {a.clienteNome} {formatHora(a.inicio)} × {b.clienteNome} {formatHora(b.inicio)} (
                  {formatProximidade(a.inicio).toLowerCase()})
                </span>
              </span>
            </li>
          );
        })}

        {dados.sobreposicoes.total > 0 && (
          <li className="pl-4 text-xs">
            {sobreposicoesOcultas > 0 && (
              <span className="text-slate-500">
                {sobreposicoesOcultas > 1
                  ? `+${sobreposicoesOcultas} outras sobreposições`
                  : '+1 outra sobreposição'}{' '}
                ·{' '}
              </span>
            )}
            <Link to="/agenda" className="font-medium text-blue-600 hover:underline">
              Ver agenda
            </Link>
          </li>
        )}

        {dados.atrasosProfissionais.map((at) => (
          <li key={at.alertaId} className="flex items-start justify-between gap-2 text-sm">
            <span className="flex items-start gap-2">
              <span className="mt-1 h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: COR_WARNING }} />
              <span className="text-slate-700">
                {at.profissionalNome && at.minutos ? (
                  <>
                    <span className="font-medium">{at.profissionalNome}</span> avisou atraso de {at.minutos} min
                  </>
                ) : (
                  at.mensagem
                )}
                {at.clientesAfetados > 0 && (
                  <span className="text-slate-500">
                    {' '}
                    · {at.clientesAfetados} cliente{at.clientesAfetados > 1 ? 's' : ''} ainda hoje
                  </span>
                )}
              </span>
            </span>
            <button
              onClick={() => resolverAtraso(at.alertaId)}
              disabled={resolvendoId === at.alertaId}
              className="shrink-0 text-xs font-medium text-blue-600 hover:underline disabled:opacity-50"
            >
              Resolver
            </button>
          </li>
        ))}

        {dados.reclamacoes.map((r) => (
          <li key={r.conversaId} className="flex items-start gap-2 text-sm">
            <span className="mt-1 h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: COR_CRITICAL }} />
            <span>
              <span className="font-medium text-slate-800">{r.clienteNome}</span>{' '}
              <span className="text-slate-500">— {r.motivo}</span>
            </span>
          </li>
        ))}

        {dados.pixMaisAntigoEm && (
          <li className="flex items-start gap-2 text-sm">
            <span className="mt-1 h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: COR_WARNING }} />
            <span className="text-slate-700">
              PIX aguardando validação — mais antigo {formatEsperaDesde(dados.pixMaisAntigoEm)}
            </span>
          </li>
        )}

        {dados.fechamentosPendentes > 0 && (
          <li className="flex items-start gap-2 text-sm">
            <span className="mt-1 h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: COR_WARNING }} />
            <span className="text-slate-700">
              {dados.fechamentosPendentes} fechamento(s) pendente(s) de registro de pagamento{' '}
              <Link to="/financeiro?aba=fechamentos" className="font-medium text-blue-600 hover:underline">
                Ver fechamentos
              </Link>
            </span>
          </li>
        )}

        {dados.produtosEstoqueBaixo.map((p) => (
          <li key={p.id} className="flex items-start gap-2 text-sm">
            <span className="mt-1 h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: COR_WARNING }} />
            <span className="text-slate-700">
              Estoque baixo: <span className="font-medium">{p.nome}</span> ({p.quantidadeAtual} {p.unidade} restante
              {p.quantidadeAtual === 1 ? '' : 's'}, mínimo {p.quantidadeMinima}){' '}
              <Link to="/estoque" className="font-medium text-blue-600 hover:underline">
                Ver estoque
              </Link>
            </span>
          </li>
        ))}

        {dados.comissoesPendentes.total > 0 && (
          <li className="flex items-start gap-2 text-sm">
            <span className="mt-1 h-2 w-2 shrink-0 rounded-full bg-slate-400" />
            <span className="text-slate-700">
              Comissão a pagar: <span className="font-medium">{formatBRL(dados.comissoesPendentes.total)}</span>
              {dados.comissoesPendentes.profissionalComMaiorSaldo && (
                <>
                  {' '}
                  (maior saldo: {dados.comissoesPendentes.profissionalComMaiorSaldo.nome},{' '}
                  {formatBRL(dados.comissoesPendentes.profissionalComMaiorSaldo.valor)})
                </>
              )}
            </span>
          </li>
        )}
      </ul>
    </div>
  );
}
