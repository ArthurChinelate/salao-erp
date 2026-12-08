import { useMemo } from 'react';
import { Navigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '../../contexts/AuthContext';
import AbaReceita from './AbaReceita';
import AbaFechamentos from './AbaFechamentos';
import AbaRegistros from './AbaRegistros';
import { DatasPersonalizadas, Periodo, SeletorPeriodo, datasDoIntervalo, ehPeriodo, intervaloDoPeriodo, validarPersonalizado } from './Periodo';

const ABAS = [
  { id: 'receita', label: 'Receita e comissões' },
  { id: 'fechamentos', label: 'Fechamentos' },
  { id: 'pagamentos', label: 'Registros de pagamento' },
] as const;

type Aba = (typeof ABAS)[number]['id'];

// Gestor/recepção's financial section. The aba lives in the URL
// (?aba=fechamentos) so the Dashboard can link straight to one.
// Profissional has no access (the comanda/pagamento endpoints 403 them)
// and keeps "Meus repasses" at /receita.
// The período is one for the whole section and also lives in the URL
// (?periodo=todo, or ?periodo=personalizado&de=YYYY-MM-DD&ate=YYYY-MM-DD,
// inclusive), so it survives switching abas. Without one, Receita opens on
// "Este mês" and the caixa abas on "Hoje", as before.
export default function Financeiro() {
  const { usuario } = useAuth();
  const [params, setParams] = useSearchParams();
  const aba: Aba = ABAS.some((a) => a.id === params.get('aba')) ? (params.get('aba') as Aba) : 'receita';
  const periodoParam = params.get('periodo');
  const periodo: Periodo = ehPeriodo(periodoParam) ? periodoParam : aba === 'receita' ? 'mes' : 'hoje';
  const datas = { de: params.get('de') ?? '', ate: params.get('ate') ?? '' };
  const personalizado = periodo === 'personalizado';
  const erroPeriodo = personalizado ? validarPersonalizado(datas) : null;
  const intervalo = useMemo(
    () => (erroPeriodo ? null : intervaloDoPeriodo(periodo, new Date(), personalizado ? datas : undefined)),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- datas is rebuilt every render; its fields are the deps
    [periodo, personalizado, datas.de, datas.ate, erroPeriodo]
  );

  const mudar = (mudanca: { aba?: Aba; periodo?: Periodo; datas?: Partial<DatasPersonalizadas> }) => {
    const novaAba = mudanca.aba ?? aba;
    // Trocar de aba só leva o período junto se ele foi escolhido.
    const novoPeriodo = mudanca.periodo ?? (periodoParam && ehPeriodo(periodoParam) ? periodo : null);
    const novos: Record<string, string> = { aba: novaAba };
    if (novoPeriodo) novos.periodo = novoPeriodo;
    if (novoPeriodo === 'personalizado') {
      // Ao escolher "Personalizado", começa pelas datas que estavam na tela.
      const atuais = personalizado ? datas : datasDoIntervalo(intervalo ?? {});
      novos.de = mudanca.datas?.de ?? atuais.de;
      novos.ate = mudanca.datas?.ate ?? atuais.ate;
    }
    setParams(novos, { replace: true });
  };

  if (usuario?.papel === 'profissional') {
    return <Navigate to="/receita" replace />;
  }

  return (
    <div className="p-4 sm:p-8">
      <h1 className="text-xl font-semibold text-slate-800">Financeiro</h1>

      <div role="tablist" className="mt-4 flex gap-1 border-b border-slate-200">
        {ABAS.map((a) => (
          <button
            key={a.id}
            role="tab"
            aria-selected={aba === a.id}
            onClick={() => mudar({ aba: a.id })}
            className={`-mb-px border-b-2 px-4 py-2 text-sm font-medium ${
              aba === a.id ? 'border-slate-800 text-slate-800' : 'border-transparent text-slate-500 hover:text-slate-700'
            }`}
          >
            {a.label}
          </button>
        ))}
      </div>

      <div className="mt-4">
        <SeletorPeriodo periodo={periodo} datas={datas} intervalo={intervalo} onChange={mudar} />
      </div>

      <div className="mt-4">
        {aba === 'receita' && <AbaReceita periodo={periodo} intervalo={intervalo} />}
        {aba === 'fechamentos' && <AbaFechamentos periodo={periodo} intervalo={intervalo} />}
        {aba === 'pagamentos' && <AbaRegistros intervalo={intervalo} />}
      </div>
    </div>
  );
}
