import bcrypt from 'bcrypt';
import dotenv from 'dotenv';
import { pool, withTransaction, setTenant } from './config/db';

dotenv.config();

// Provisions a new salão plus its first gestor. Replaces the old public
// POST /api/auth/signup: there's no self-serve sign-up anymore, so new
// tenants are created by whoever runs the platform. Unlike seed.ts this
// never touches existing salões, so it's safe against production
// (point DATABASE_URL at it).
//
//   npm run criar-salao -- "Nome do Salão" "Nome da Gestora" email@x.com senha123
async function criarSalao() {
  const [salaoNome, nome, email, senha] = process.argv.slice(2);

  if (!salaoNome?.trim() || !nome?.trim() || !email?.trim() || !senha) {
    throw new Error('Uso: npm run criar-salao -- "<nome do salão>" "<nome do gestor>" <email> <senha>');
  }
  if (senha.length < 6) {
    throw new Error('A senha deve ter pelo menos 6 caracteres.');
  }

  const senhaHash = await bcrypt.hash(senha, 10);

  // One transaction: a duplicate email (unique violation) rolls back the
  // salão and its horários too, so no orphan tenant is left behind.
  const { salao, usuarioId } = await withTransaction(async (client) => {
    const {
      rows: [salao],
    } = await client.query('INSERT INTO saloes (nome) VALUES ($1) RETURNING id, slug', [salaoNome.trim()]);
    await setTenant(client, salao.id);

    // Same 09:00-19:00 / domingo-fechado defaults seed.ts uses, so
    // Configurações' horário section has real rows to edit
    // (updateHorarios only UPDATEs existing rows).
    await client.query(
      `INSERT INTO horarios_funcionamento (salao_id, dia_semana, aberto, abertura, fechamento)
       SELECT $1, dia, dia != 0, '09:00', '19:00' FROM generate_series(0, 6) AS dia`,
      [salao.id]
    );

    const {
      rows: [usuario],
    } = await client.query(
      `INSERT INTO usuarios (salao_id, nome, email, senha_hash, papel) VALUES ($1, $2, $3, $4, 'gestor')
       RETURNING id`,
      [salao.id, nome.trim(), email.trim(), senhaHash]
    );
    return { salao, usuarioId: usuario.id as number };
  });

  console.log(`Salão #${salao.id} criado (slug: ${salao.slug}); gestor #${usuarioId} entra com ${email.trim()}.`);
}

criarSalao()
  .catch((error: any) => {
    if (error?.code === '23505') {
      console.error('[ERROR] Já existe uma conta com este e-mail.');
    } else {
      console.error('[ERROR]', error?.message ?? error);
    }
    process.exitCode = 1;
  })
  .finally(() => pool.end());
