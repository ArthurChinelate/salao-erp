import { DashboardData } from './types';
import { formatBRL } from '../../utils/format';

const COR_BARRA = '#9ec5f4';

function iniciais(nome: string) {
  return nome
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0].toUpperCase())
    .join('');
}

interface Props {
  dados: DashboardData['estaSemana'];
}

export default function EstaSemana({ dados }: Props) {
  const maxServico = Math.max(1, ...dados.topServicos.map((s) => s.receita));

  return (
    <div className="rounded-lg bg-white p-5 shadow-sm">
      <h2 className="text-sm font-medium text-slate-600">Esta semana</h2>

      <div className="mt-4">
        <p className="text-xs font-medium text-slate-400">Top serviços</p>
        {dados.topServicos.length === 0 && <p className="mt-1 text-sm text-slate-400">Sem dados ainda.</p>}
        <ul className="mt-2 space-y-2">
          {dados.topServicos.map((s) => (
            <li key={s.id} className="text-sm">
              <div className="flex justify-between text-slate-700">
                <span>
                  {s.nome} <span className="text-slate-400">×{s.quantidade}</span>
                </span>
                <span className="font-medium">{formatBRL(s.receita)}</span>
              </div>
              <div className="mt-1 h-1.5 rounded-full bg-slate-100">
                <div
                  className="h-1.5 rounded-full"
                  style={{ width: `${(s.receita / maxServico) * 100}%`, backgroundColor: COR_BARRA }}
                />
              </div>
            </li>
          ))}
        </ul>
      </div>

      <div className="mt-5">
        <p className="text-xs font-medium text-slate-400">Top profissionais</p>
        {dados.topProfissionais.length === 0 && <p className="mt-1 text-sm text-slate-400">Sem dados ainda.</p>}
        <ul className="mt-2 space-y-2">
          {dados.topProfissionais.map((p) => (
            <li key={p.id} className="flex items-center gap-3 text-sm">
              <span
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-xs font-semibold text-white"
                style={{ backgroundColor: p.cor }}
              >
                {iniciais(p.nome)}
              </span>
              <span className="flex-1 text-slate-700">{p.nome}</span>
              <span className="text-xs text-slate-400">{p.quantidade} atend.</span>
              <span className="font-medium text-slate-700">{formatBRL(p.receita)}</span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
