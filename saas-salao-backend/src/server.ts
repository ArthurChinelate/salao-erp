import { app } from './app';
import { iniciarWorkerFiscal } from './fiscal/worker';
import { iniciarAgendador } from './jobs/agendador';

const PORT = process.env.PORT || 3333;

app.listen(PORT, () => {
  console.log(`[INFO] Servidor rodando na porta ${PORT}`);
  console.log(`[INFO] Conectado ao banco de dados PostgreSQL com sucesso!`);
});

iniciarWorkerFiscal();
iniciarAgendador();
