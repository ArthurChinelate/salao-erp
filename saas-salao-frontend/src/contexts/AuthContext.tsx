import { createContext, useContext, useEffect, useState, ReactNode } from 'react';
import { api } from '../services/api';

export type Papel = 'gestor' | 'recepcao' | 'profissional' | 'contador';
export type Perfil = 'dono' | 'gerente' | 'recepcionista' | 'profissional' | 'contador';
export type Permissao =
  | 'faturamento.ver' | 'financeiro.editar' | 'comissao.editar' | 'cancelamento' | 'preco.editar' | 'auditoria.ver'
  | 'fiscal.ver' | 'fiscal.emitir' | 'unidades.gerenciar' | 'estoque.editar' | 'compras.editar' | 'crm.prontuario';

export interface Usuario {
  id: number;
  nome: string;
  papel: Papel;
  email?: string;
  salaoId?: number;
  // Only for a profissional: their profissionais.id, and whether the gestor
  // lets them book in their own agenda (Equipe → "Pode criar agendamentos").
  profissionalId?: number;
  podeAgendar?: boolean;
  // ERP: perfil granular, o que ele pode fazer e a unidade (filial) atual.
  perfil?: Perfil;
  permissoes?: Permissao[];
  unidade?: { id: number; nome: string; nomeUnidade: string | null; empresaId: number; empresaNome: string };
}

interface AuthContextValue {
  usuario: Usuario | null;
  loading: boolean;
  login: (email: string, senha: string) => Promise<void>;
  logout: () => void;
  trocarUnidade: (salaoId: number) => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);
const TOKEN_KEY = 'salao_token';

export function AuthProvider({ children }: { children: ReactNode }) {
  const [usuario, setUsuario] = useState<Usuario | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const token = localStorage.getItem(TOKEN_KEY);
    if (!token) {
      setLoading(false);
      return;
    }

    // Only a 401/403 means the login itself is gone. A network error or a
    // 5xx (e.g. Render's free backend waking up) keeps the token: every tab
    // shares it, so dropping it here would log out a dashboard tab that's
    // still open — "Ver como o cliente vê" opens /s/:slug in a new tab, and
    // the gestor's next save came back "Acesso negado. Token não fornecido."
    api
      .get<Usuario>('/auth/me')
      .then((res) => setUsuario(res.data))
      .catch((err) => {
        const status = err?.response?.status;
        if (status === 401 || status === 403) localStorage.removeItem(TOKEN_KEY);
      })
      .finally(() => setLoading(false));
  }, []);

  const login = async (email: string, senha: string) => {
    const res = await api.post<{ token: string; usuario: Usuario }>('/auth/login', { email, senha });
    localStorage.setItem(TOKEN_KEY, res.data.token);
    setUsuario(res.data.usuario);
  };

  // Troca de filial: o backend devolve um token novo com o tenant da unidade.
  const trocarUnidade = async (salaoId: number) => {
    const res = await api.post<{ token: string }>('/unidades/trocar', { salaoId });
    localStorage.setItem(TOKEN_KEY, res.data.token);
    window.location.assign('/');
  };

  const logout = () => {
    localStorage.removeItem(TOKEN_KEY);
    setUsuario(null);
  };

  return (
    <AuthContext.Provider value={{ usuario, loading, login, logout, trocarUnidade }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth deve ser usado dentro de um AuthProvider.');
  }
  return context;
}
