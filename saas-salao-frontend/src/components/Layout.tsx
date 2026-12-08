import { useEffect, useState } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import { menuParaPapel } from '../config/menu';
import { api } from '../services/api';
import AlterarSenhaModal from './AlterarSenhaModal';

const PAPEL_LABEL: Record<string, string> = {
  gestor: 'Gestor',
  recepcao: 'Recepção',
  profissional: 'Profissional',
  contador: 'Contador',
  dono: 'Dono',
  gerente: 'Gerente',
  recepcionista: 'Recepcionista',
};

interface UnidadeAcesso {
  id: number;
  nome: string;
  nomeUnidade: string | null;
}

interface Salao {
  nome: string;
  logoUrl: string | null;
}

function inicioFimDeHoje() {
  const inicio = new Date();
  inicio.setHours(0, 0, 0, 0);
  const fim = new Date();
  fim.setHours(23, 59, 59, 999);
  return { inicio: inicio.toISOString(), fim: fim.toISOString() };
}

export default function Layout() {
  const { usuario, logout, trocarUnidade } = useAuth();
  const [unidades, setUnidades] = useState<UnidadeAcesso[]>([]);
  const [badges, setBadges] = useState<{ agenda?: number; pix?: number; fechamentos?: number; atendimentos?: number }>({});
  const [salao, setSalao] = useState<Salao | null>(null);
  const [alterandoSenha, setAlterandoSenha] = useState(false);
  // On phones the sidebar is an off-canvas drawer; it closes on every route change.
  const [menuAberto, setMenuAberto] = useState(false);
  const { pathname } = useLocation();

  useEffect(() => {
    setMenuAberto(false);
  }, [pathname]);

  useEffect(() => {
    if (!usuario) return;
    if (usuario.papel !== 'contador') api.get<Salao>('/salao').then((res) => setSalao(res.data)).catch(() => {});
    api.get<UnidadeAcesso[]>('/unidades').then((res) => setUnidades(res.data)).catch(() => {});
  }, [usuario]);

  useEffect(() => {
    if (!usuario) return;

    const { inicio, fim } = inicioFimDeHoje();
    api
      .get('/agendamentos', { params: { inicio, fim } })
      .then((res) => setBadges((b) => ({ ...b, agenda: res.data.length })))
      .catch(() => {});

    if (usuario.papel === 'gestor' || usuario.papel === 'recepcao') {
      api
        .get('/pagamentos', { params: { status: 'aguardando_validacao' } })
        .then((res) => setBadges((b) => ({ ...b, pix: res.data.length })))
        .catch(() => {});

      api
        .get('/comandas', { params: { status: 'aberta' } })
        .then((res) => setBadges((b) => ({ ...b, fechamentos: res.data.length })))
        .catch(() => {});

      api
        .get('/conversas')
        .then((res) => setBadges((b) => ({ ...b, atendimentos: res.data.conversas.length })))
        .catch(() => {});
    }
  }, [usuario]);

  if (!usuario) return null;

  const badgePorPath: Record<string, number | undefined> = {
    '/agenda': badges.agenda,
    '/financeiro': (badges.pix ?? 0) + (badges.fechamentos ?? 0) || undefined,
    '/atendimentos': badges.atendimentos,
  };
  const totalBadges = Object.values(badgePorPath).reduce<number>((t, n) => t + (n ?? 0), 0);

  return (
    <div className="flex min-h-screen bg-slate-100">
      <header className="fixed inset-x-0 top-0 z-20 flex h-14 items-center gap-3 bg-slate-900 px-4 text-slate-100 md:hidden">
        <button
          type="button"
          onClick={() => setMenuAberto(true)}
          aria-label="Abrir menu"
          className="-ml-2 rounded p-2 hover:bg-slate-800"
        >
          <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round">
            <path d="M4 6h16M4 12h16M4 18h16" />
          </svg>
        </button>
        {salao?.logoUrl && <img src={salao.logoUrl} alt="" className="h-7 w-7 shrink-0 rounded object-cover" />}
        <p className="min-w-0 flex-1 truncate font-semibold">{salao?.nome ?? 'Salão ERP'}</p>
        {totalBadges > 0 && (
          <span className="rounded-full bg-rose-500 px-2 py-0.5 text-xs font-semibold text-white">{totalBadges}</span>
        )}
      </header>

      {menuAberto && (
        <div className="fixed inset-0 z-40 bg-slate-900/50 md:hidden" onClick={() => setMenuAberto(false)} />
      )}

      <aside
        className={`fixed inset-y-0 left-0 z-50 rolagem flex w-64 flex-col overflow-y-auto bg-slate-900 text-slate-100 transition-transform md:sticky md:top-0 md:z-auto md:h-screen md:w-60 md:shrink-0 md:translate-x-0 ${
          menuAberto ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="border-b border-slate-800 px-5 py-5">
          <div className="flex items-center gap-2">
            {salao?.logoUrl && (
              <img src={salao.logoUrl} alt="" className="h-8 w-8 shrink-0 rounded object-cover" />
            )}
            <p className="min-w-0 flex-1 truncate text-lg font-semibold">{salao?.nome ?? 'Salão ERP'}</p>
            <button
              type="button"
              onClick={() => setMenuAberto(false)}
              aria-label="Fechar menu"
              className="-mr-2 rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-white md:hidden"
            >
              <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round">
                <path d="M6 6l12 12M18 6L6 18" />
              </svg>
            </button>
          </div>
          <div className="mt-2 flex items-center gap-2 text-xs text-emerald-400">
            <span className="h-2 w-2 rounded-full bg-emerald-400" />
            ONLINE
          </div>
        </div>

        {unidades.length > 1 && (
          <div className="border-b border-slate-800 px-5 py-3">
            <label className="text-[11px] uppercase tracking-wide text-slate-500" htmlFor="unidade-atual">
              Unidade
            </label>
            <select
              id="unidade-atual"
              value={usuario.unidade?.id ?? usuario.salaoId ?? ''}
              onChange={(e) => trocarUnidade(Number(e.target.value))}
              className="mt-1 w-full rounded bg-slate-800 px-2 py-1.5 text-sm text-white"
            >
              {unidades.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.nomeUnidade ?? u.nome}
                </option>
              ))}
            </select>
          </div>
        )}

        <nav className="flex-1 space-y-1 px-3 py-4">
          {menuParaPapel(usuario.papel, usuario.permissoes).map((item, i, lista) => (
            <div key={item.path}>
            {item.grupo === 'erp' && lista[i - 1]?.grupo !== 'erp' && i > 0 && (
              <p className="px-3 pb-1 pt-4 text-[11px] uppercase tracking-wide text-slate-500">Gestão</p>
            )}
            <NavLink
              key={item.path}
              to={item.path}
              className={({ isActive }) =>
                `flex items-center justify-between rounded px-3 py-2 text-sm font-medium ${
                  isActive ? 'bg-slate-800 text-white' : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                }`
              }
            >
              <span>{item.label}</span>
              {!!badgePorPath[item.path] && (
                <span className="rounded-full bg-rose-500 px-2 py-0.5 text-xs font-semibold text-white">
                  {badgePorPath[item.path]}
                </span>
              )}
            </NavLink>
            </div>
          ))}
        </nav>

        <div className="border-t border-slate-800 px-5 py-4 text-sm">
          <p className="font-medium text-white">{usuario.nome}</p>
          <p className="text-slate-400">{PAPEL_LABEL[usuario.perfil ?? usuario.papel] ?? usuario.papel}</p>
          <div className="mt-3 flex gap-4">
            <button onClick={() => setAlterandoSenha(true)} className="text-xs text-slate-400 hover:text-white">
              Alterar senha
            </button>
            <button onClick={logout} className="text-xs text-slate-400 hover:text-white">
              Sair
            </button>
          </div>
        </div>
      </aside>

      {alterandoSenha && <AlterarSenhaModal onClose={() => setAlterandoSenha(false)} />}

      <main className="min-w-0 flex-1 pt-14 md:pt-0">
        <Outlet />
      </main>
    </div>
  );
}
