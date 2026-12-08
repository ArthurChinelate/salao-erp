import { useEffect, useState } from 'react';
import { api } from '../../services/api';
import FiscalServicosParceiros from './FiscalServicosParceiros';

// Configurações > Fiscal: dados fiscais do salão, o certificado A1, um teste
// de assinatura e os dados fiscais de serviços e parceiros. A NFS-e é emitida
// na comanda fechada (Financeiro > Fechamentos).


interface ConfigFiscal {
  cnpj: string;
  razaoSocial: string;
  nomeFantasia: string | null;
  inscricaoMunicipal: string | null;
  inscricaoEstadual: string | null;
  regime: 'mei' | 'simples' | 'normal';
  logradouro: string;
  numero: string;
  complemento: string | null;
  bairro: string;
  cep: string;
  codigoMunicipio: string;
  municipio: string;
  uf: string;
  ambiente: 'homologacao' | 'producao';
  serieDps: number;
  proximoNumeroDps: number;
  regimeApuracaoSn: 1 | 2 | 3;
  aliquotaIss: number | string | null;
  percentualTributosSn: number | string | null;
  percentualTributosProdutos: number | string | null;
}

interface Certificado {
  titular: string;
  cnpj: string;
  emissor: string;
  validoAte: string;
  diasParaVencer: number;
}

interface RespostaConfig {
  cofreDisponivel: boolean;
  producaoLiberada: boolean;
  config: ConfigFiscal | null;
  certificado: Certificado | null;
}

const vazio: ConfigFiscal = {
  cnpj: '',
  razaoSocial: '',
  nomeFantasia: '',
  inscricaoMunicipal: '',
  inscricaoEstadual: '',
  regime: 'simples',
  logradouro: '',
  numero: '',
  complemento: '',
  bairro: '',
  cep: '',
  codigoMunicipio: '',
  municipio: '',
  uf: '',
  ambiente: 'homologacao',
  serieDps: 900,
  proximoNumeroDps: 1,
  regimeApuracaoSn: 1,
  aliquotaIss: '',
  percentualTributosSn: 6,
  percentualTributosProdutos: 8,
};

const inputClass =
  'mt-1 block w-full rounded border border-slate-300 px-3 py-2 text-sm focus:border-slate-500 focus:outline-none';

const formatarCnpj = (v: string) =>
  v.replace(/\D/g, '').replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5');

const mensagemDeErro = (err: any) =>
  err?.response?.status === 401
    ? 'Sua sessão terminou. Saia e entre de novo.'
    : (err?.response?.data?.error ?? 'Não foi possível concluir. Tente novamente.');

const lerComoBase64 = (arquivo: File) =>
  new Promise<string>((resolve, reject) => {
    const leitor = new FileReader();
    leitor.onload = () => resolve(String(leitor.result).replace(/^data:[^,]*,/, ''));
    leitor.onerror = () => reject(leitor.error);
    leitor.readAsDataURL(arquivo);
  });

export default function FiscalSection() {
  const [dados, setDados] = useState<RespostaConfig | null>(null);
  const [config, setConfig] = useState<ConfigFiscal>(vazio);
  const [salvando, setSalvando] = useState(false);
  const [mensagem, setMensagem] = useState<string | null>(null);

  const [arquivo, setArquivo] = useState<File | null>(null);
  const [senha, setSenha] = useState('');
  const [enviando, setEnviando] = useState(false);
  const [mensagemCert, setMensagemCert] = useState<string | null>(null);

  const [testando, setTestando] = useState(false);
  const [resultadoTeste, setResultadoTeste] = useState<string | null>(null);

  const carregar = () =>
    api.get<RespostaConfig>('/fiscal/config').then((res) => {
      setDados(res.data);
      if (res.data.config) {
        setConfig({ ...vazio, ...res.data.config, cnpj: formatarCnpj(res.data.config.cnpj) });
      }
    });

  useEffect(() => {
    carregar();
  }, []);

  if (!dados) return <div className="text-sm text-slate-500">Carregando...</div>;

  const atualizar = (mudanca: Partial<ConfigFiscal>) => setConfig({ ...config, ...mudanca });

  const salvar = async () => {
    setSalvando(true);
    setMensagem(null);
    try {
      const numeroOuNulo = (v: number | string | null) =>
        v === null || String(v).trim() === '' ? null : Number(String(v).replace(',', '.'));
      await api.put('/fiscal/config', {
        ...config,
        aliquotaIss: numeroOuNulo(config.aliquotaIss),
        percentualTributosSn: numeroOuNulo(config.percentualTributosSn),
        percentualTributosProdutos: numeroOuNulo(config.percentualTributosProdutos),
      });
      await carregar();
      setMensagem('Dados fiscais salvos.');
    } catch (err) {
      setMensagem(mensagemDeErro(err));
    } finally {
      setSalvando(false);
    }
  };

  const enviarCertificado = async () => {
    if (!arquivo) return;
    setEnviando(true);
    setMensagemCert(null);
    try {
      await api.post('/fiscal/certificado', { arquivoBase64: await lerComoBase64(arquivo), senha });
      setSenha('');
      setArquivo(null);
      await carregar();
      setMensagemCert('Certificado salvo.');
    } catch (err) {
      setMensagemCert(mensagemDeErro(err));
    } finally {
      setEnviando(false);
    }
  };

  const testar = async () => {
    setTestando(true);
    setResultadoTeste(null);
    try {
      const res = await api.post<{ ok: boolean; idDps: string }>('/fiscal/teste-assinatura');
      setResultadoTeste(
        res.data.ok
          ? `Assinatura válida. DPS de teste ${res.data.idDps} assinada com o certificado do salão.`
          : 'A assinatura não conferiu. Confira o certificado.'
      );
    } catch (err) {
      setResultadoTeste(mensagemDeErro(err));
    } finally {
      setTestando(false);
    }
  };

  const cert = dados.certificado;
  const issPeloSimples = config.regime === 'mei' || (config.regime === 'simples' && config.regimeApuracaoSn === 1);
  const campo = (rotulo: string, chave: keyof ConfigFiscal, props: Record<string, unknown> = {}) => (
    <label className="block text-sm font-medium text-slate-600">
      {rotulo}
      <input
        type="text"
        value={(config[chave] as string | number | null) ?? ''}
        onChange={(e) => atualizar({ [chave]: e.target.value } as Partial<ConfigFiscal>)}
        className={inputClass}
        {...props}
      />
    </label>
  );

  return (
    <div className="max-w-2xl rounded-lg bg-white p-5 shadow-sm">
      <p className="text-sm font-medium text-slate-700">Fiscal</p>
      <p className="mt-1 text-xs text-slate-500">
        Dados do salão para as notas fiscais e o certificado digital A1. A NFS-e de cada comanda fechada é emitida em
        Financeiro &gt; Fechamentos, abrindo a comanda.
      </p>

      {!dados.cofreDisponivel && (
        <p className="mt-3 rounded bg-amber-50 px-3 py-2 text-xs text-amber-800">
          O servidor ainda não tem a chave do cofre fiscal configurada. Os dados podem ser salvos, mas o certificado só
          pode ser enviado depois disso.
        </p>
      )}

      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        {campo('CNPJ', 'cnpj', { inputMode: 'numeric', placeholder: '00.000.000/0000-00' })}
        <label className="block text-sm font-medium text-slate-600">
          Regime tributário
          <select
            value={config.regime}
            onChange={(e) => atualizar({ regime: e.target.value as ConfigFiscal['regime'] })}
            className={inputClass}
          >
            <option value="mei">MEI</option>
            <option value="simples">Simples Nacional</option>
            <option value="normal">Lucro presumido ou real</option>
          </select>
        </label>
        <div className="sm:col-span-2">{campo('Razão social', 'razaoSocial')}</div>
        {campo('Nome fantasia', 'nomeFantasia')}
        {campo('Inscrição municipal', 'inscricaoMunicipal')}
        {campo('Inscrição estadual', 'inscricaoEstadual')}
        <div className="hidden sm:block" />
        <div className="sm:col-span-2">{campo('Logradouro', 'logradouro')}</div>
        {campo('Número', 'numero')}
        {campo('Complemento', 'complemento')}
        {campo('Bairro', 'bairro')}
        {campo('CEP', 'cep', { inputMode: 'numeric' })}
        {campo('Município', 'municipio')}
        {campo('UF', 'uf', { maxLength: 2 })}
        {campo('Código do município (IBGE)', 'codigoMunicipio', { inputMode: 'numeric', maxLength: 7 })}
        <label className="block text-sm font-medium text-slate-600">
          Ambiente
          <select
            value={config.ambiente}
            onChange={(e) => atualizar({ ambiente: e.target.value as ConfigFiscal['ambiente'] })}
            className={inputClass}
          >
            <option value="homologacao">Homologação (testes)</option>
            <option value="producao" disabled={!dados.producaoLiberada && config.ambiente !== 'producao'}>
              Produção{dados.producaoLiberada ? '' : ' (ainda não liberada)'}
            </option>
          </select>
        </label>
        {config.regime === 'simples' && (
          <label className="block text-sm font-medium text-slate-600 sm:col-span-2">
            Apuração no Simples Nacional
            <select
              value={config.regimeApuracaoSn}
              onChange={(e) => atualizar({ regimeApuracaoSn: Number(e.target.value) as 1 | 2 | 3 })}
              className={inputClass}
            >
              <option value={1}>Federais e ISS pelo Simples</option>
              <option value={2}>Federais pelo Simples, ISS por fora</option>
              <option value={3}>Federais e ISS por fora</option>
            </select>
          </label>
        )}
        {campo('Alíquota do ISS (%)', 'aliquotaIss', {
          inputMode: 'decimal',
          placeholder: issPeloSimples ? 'Não vai na nota' : 'ex.: 5',
          disabled: issPeloSimples,
        })}
        {campo('Tributos aproximados: serviços (%)', 'percentualTributosSn', {
          inputMode: 'decimal',
          placeholder: '6',
        })}
        {campo('Tributos aproximados: produtos (%)', 'percentualTributosProdutos', {
          inputMode: 'decimal',
          placeholder: '8',
        })}
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-3">
        <button
          onClick={salvar}
          disabled={salvando}
          className="rounded bg-slate-800 px-4 py-2 text-sm font-medium text-white hover:bg-slate-700 disabled:opacity-50"
        >
          {salvando ? 'Salvando...' : 'Salvar dados fiscais'}
        </button>
        {mensagem && <span className="text-sm text-slate-500">{mensagem}</span>}
      </div>

      <div className="mt-6 border-t border-slate-100 pt-5">
        <p className="text-sm font-medium text-slate-700">Certificado digital A1</p>
        {cert ? (
          <div className="mt-2 text-sm text-slate-600">
            <p>
              {cert.titular} · CNPJ {formatarCnpj(cert.cnpj)}
            </p>
            <p className="text-xs text-slate-500">
              Emitido por {cert.emissor}. Válido até {new Date(cert.validoAte).toLocaleDateString('pt-BR')}
              {cert.diasParaVencer <= 30 ? (
                <span className="ml-1 font-medium text-amber-700">(vence em {cert.diasParaVencer} dias)</span>
              ) : (
                ` (${cert.diasParaVencer} dias)`
              )}
              .
            </p>
          </div>
        ) : (
          <p className="mt-1 text-xs text-slate-500">
            Nenhum certificado enviado. Use o arquivo .pfx do e-CNPJ A1 do salão; o arquivo e a senha ficam guardados
            cifrados e não aparecem mais na tela.
          </p>
        )}

        <div className="mt-3 flex flex-wrap items-end gap-3">
          <label className="inline-block cursor-pointer rounded border border-slate-300 px-3 py-1.5 text-sm font-medium text-slate-600 hover:bg-slate-50">
            {arquivo ? arquivo.name : cert ? 'Trocar certificado (.pfx)' : 'Escolher certificado (.pfx)'}
            <input
              type="file"
              accept=".pfx,.p12,application/x-pkcs12"
              className="hidden"
              onChange={(e) => setArquivo(e.target.files?.[0] ?? null)}
            />
          </label>
          <label className="block text-sm font-medium text-slate-600">
            Senha do certificado
            <input
              type="password"
              autoComplete="off"
              value={senha}
              onChange={(e) => setSenha(e.target.value)}
              className={`${inputClass} max-w-[14rem]`}
            />
          </label>
          <button
            onClick={enviarCertificado}
            disabled={enviando || !arquivo || !senha || !dados.cofreDisponivel}
            className="rounded bg-slate-800 px-4 py-2 text-sm font-medium text-white hover:bg-slate-700 disabled:opacity-50"
          >
            {enviando ? 'Enviando...' : 'Enviar certificado'}
          </button>
        </div>
        {mensagemCert && <p className="mt-2 text-sm text-slate-500">{mensagemCert}</p>}

        {cert && (
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <button
              onClick={testar}
              disabled={testando}
              className="rounded border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              {testando ? 'Testando...' : 'Testar assinatura'}
            </button>
            {resultadoTeste && <span className="text-sm text-slate-600">{resultadoTeste}</span>}
          </div>
        )}
      </div>

      <FiscalServicosParceiros />
    </div>
  );
}
