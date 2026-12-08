import { useEffect, useState } from 'react';
import { api } from '../services/api';

interface Perfil {
  profissionalId: number;
  instagram: string | null;
  bio: string | null;
}

interface Props {
  profissionalId: number | 'me';
}

export const BIO_MAXIMA = 500;

// A profissional's profile on the salão's página pública: their Instagram
// (shown as a button) and a short bio, on the Profissionais section and
// their own page. Used by the profissional themself (Meus horários) and by
// the gestor (Horários → Equipe).
export default function PerfilPublicoEditor({ profissionalId }: Props) {
  const [carregado, setCarregado] = useState(false);
  const [instagram, setInstagram] = useState('');
  const [bio, setBio] = useState('');
  const [salvando, setSalvando] = useState(false);
  const [mensagem, setMensagem] = useState<string | null>(null);

  useEffect(() => {
    setCarregado(false);
    setMensagem(null);
    api.get<Perfil>(`/profissionais/${profissionalId}/perfil`).then((res) => {
      setInstagram(res.data.instagram ?? '');
      setBio(res.data.bio ?? '');
      setCarregado(true);
    });
  }, [profissionalId]);

  if (!carregado) return <div className="text-sm text-slate-500">Carregando...</div>;

  const salvar = async () => {
    setSalvando(true);
    setMensagem(null);
    try {
      const res = await api.put<Perfil>(`/profissionais/${profissionalId}/perfil`, { instagram, bio });
      setInstagram(res.data.instagram ?? '');
      setBio(res.data.bio ?? '');
      setMensagem('Perfil salvo com sucesso.');
    } catch (err: any) {
      setMensagem(err?.response?.data?.error ?? 'Não foi possível salvar. Tente novamente.');
    } finally {
      setSalvando(false);
    }
  };

  return (
    <div className="max-w-2xl space-y-4">
      <label className="block">
        <span className="text-sm font-medium text-slate-700">Instagram</span>
        <div className="mt-1 flex items-center rounded border border-slate-300 bg-white focus-within:border-slate-500">
          <span className="pl-3 text-sm text-slate-400">@</span>
          <input
            type="text"
            value={instagram}
            onChange={(e) => setInstagram(e.target.value)}
            placeholder="seu.perfil"
            aria-label="Instagram"
            className="w-full rounded px-1 py-2 text-sm focus:outline-none"
          />
        </div>
        <span className="mt-1 block text-xs text-slate-400">Vira um botão na sua página. Pode colar o link do perfil.</span>
      </label>
      <label className="block">
        <span className="text-sm font-medium text-slate-700">Bio</span>
        <textarea
          value={bio}
          onChange={(e) => setBio(e.target.value)}
          maxLength={BIO_MAXIMA}
          rows={4}
          aria-label="Bio"
          placeholder="Conte aos clientes sobre você: especialidades, experiência, estilo..."
          className="mt-1 block w-full rounded border border-slate-300 px-3 py-2 text-sm focus:border-slate-500 focus:outline-none"
        />
        <span className="mt-1 block text-right text-xs text-slate-400">
          {bio.length}/{BIO_MAXIMA}
        </span>
      </label>
      <div className="flex flex-wrap items-center gap-3">
        <button
          onClick={salvar}
          disabled={salvando}
          className="rounded bg-slate-800 px-4 py-2 text-sm font-medium text-white hover:bg-slate-700 disabled:opacity-50"
        >
          {salvando ? 'Salvando...' : 'Salvar perfil'}
        </button>
        {mensagem && <span className="text-sm text-slate-500">{mensagem}</span>}
      </div>
    </div>
  );
}
