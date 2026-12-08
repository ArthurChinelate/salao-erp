// Mensagem de erro que o backend manda em { error }, ou um texto padrão.
export const mensagemDeErro = (e: unknown, padrao: string) =>
  (e as { response?: { data?: { error?: string } } })?.response?.data?.error ?? padrao;
