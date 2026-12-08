import HorarioTrabalhoEditor from '../../components/HorarioTrabalhoEditor';
import DuracoesServicoEditor from '../../components/DuracoesServicoEditor';
import HorariosFechadosEditor from '../../components/HorariosFechadosEditor';

export default function MeusHorarios() {
  return (
    <div className="space-y-6 p-4 sm:p-8">
      <div>
        <h1 className="text-xl font-semibold text-slate-800">Meus horários</h1>
        <p className="mt-1 text-sm text-slate-500">
          Os dias e horários em que você atende. A recepção só consegue marcar clientes com você dentro deles.
        </p>
      </div>
      <HorarioTrabalhoEditor profissionalId="me" />

      <div className="border-t border-slate-200 pt-6">
        <h2 className="text-base font-semibold text-slate-800">Horários fechados</h2>
        <p className="mt-1 text-sm text-slate-500">
          Feche partes do seu horário, como o almoço de toda terça das 12:00 às 14:00. Ninguém consegue agendar nelas, e a
          Agenda mostra como fechado. Você também pode fazer isso pela Agenda, em "Fechar horário".
        </p>
        <div className="mt-3">
          <HorariosFechadosEditor profissionalId="me" />
        </div>
      </div>

      <div className="border-t border-slate-200 pt-6">
        <h2 className="text-base font-semibold text-slate-800">Meu tempo por serviço</h2>
        <p className="mt-1 text-sm text-slate-500">
          A agenda e o agendamento online usam esses tempos para encaixar os seus clientes.
        </p>
        <div className="mt-3">
          <DuracoesServicoEditor profissionalId="me" />
        </div>
      </div>
    </div>
  );
}
