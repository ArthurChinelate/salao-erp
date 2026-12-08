// Serviço lists are ordered by the nome de consulta (the team's internal
// name, e.g. the price-list name with its size number) while only the nome
// de mostra is shown. Sorted here rather than in SQL because the database
// collation varies between environments (C locally, so "Á" would sort after
// "z") and pt-BR order must not depend on it. `numeric` keeps "Finalização 2"
// before "Finalização 10".
const collator = new Intl.Collator('pt-BR', { numeric: true });

export const compararConsulta = (a: string, b: string) => collator.compare(a, b);

// Staff lists (Serviços, Agenda/Comanda pickers, tempos por profissional).
export const ordenarPorConsulta = <T extends { nome_consulta: string }>(servicos: T[]): T[] =>
  [...servicos].sort((a, b) => collator.compare(a.nome_consulta, b.nome_consulta));

// Client lists (página pública, agendamento online, WhatsApp bot) are grouped
// by categoria, so: categoria (sem categoria last), then nome de consulta.
export const ordenarParaCliente = <T extends { categoria: string | null; nome_consulta: string }>(servicos: T[]): T[] =>
  [...servicos].sort((a, b) => {
    if (!a.categoria !== !b.categoria) return a.categoria ? -1 : 1;
    return collator.compare(a.categoria ?? '', b.categoria ?? '') || collator.compare(a.nome_consulta, b.nome_consulta);
  });
