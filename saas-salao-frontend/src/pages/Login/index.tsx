import { FormEvent, useState } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { useAuth } from '../../contexts/AuthContext';
import CampoSenha from '../../components/CampoSenha';

export default function Login() {
  const { usuario, loading, login } = useAuth();
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [senha, setSenha] = useState('');
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);

  if (!loading && usuario) {
    return <Navigate to="/" replace />;
  }

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setErro(null);
    setEnviando(true);
    try {
      await login(email, senha);
      navigate('/');
    } catch {
      setErro('E-mail ou senha inválidos.');
    } finally {
      setEnviando(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-100">
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-sm rounded-lg bg-white p-8 shadow-sm"
      >
        <h1 className="text-xl font-semibold text-slate-800">Salão ERP · Acesso da equipe</h1>
        <p className="mb-6 mt-1 text-sm text-slate-500">Para gestores, recepção e profissionais do salão.</p>

        <label className="mb-1 block text-sm font-medium text-slate-600" htmlFor="email">
          E-mail
        </label>
        <input
          id="email"
          type="email"
          required
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          className="mb-4 w-full rounded border border-slate-300 px-3 py-2 text-sm focus:border-slate-500 focus:outline-none"
        />

        <label className="mb-1 block text-sm font-medium text-slate-600" htmlFor="senha">
          Senha
        </label>
        <div className="mb-4">
          <CampoSenha
            id="senha"
            required
            value={senha}
            onChange={(e) => setSenha(e.target.value)}
            className="w-full rounded border border-slate-300 px-3 py-2 text-sm focus:border-slate-500 focus:outline-none"
          />
        </div>

        {erro && <p className="mb-4 text-sm text-red-600">{erro}</p>}

        <button
          type="submit"
          disabled={enviando}
          className="w-full rounded bg-slate-800 py-2 text-sm font-medium text-white hover:bg-slate-700 disabled:opacity-50"
        >
          {enviando ? 'Entrando...' : 'Entrar'}
        </button>

        {/* Client accounts are a separate login, on each salão's own page. */}
        <p className="mt-6 rounded bg-slate-50 p-3 text-xs text-slate-500">
          É cliente de um salão? Este acesso é só para a equipe. Entre ou crie sua conta na página do seu salão,
          pelo botão <strong className="font-medium">Entrar</strong> ou <strong className="font-medium">Criar conta</strong>.
        </p>

        <Link to="/" className="mt-4 block text-center text-xs text-slate-500 hover:text-slate-700">
          Voltar para o início
        </Link>
      </form>
    </div>
  );
}
