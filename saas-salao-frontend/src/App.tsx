import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import ProtectedRoute from './components/ProtectedRoute';
import Layout from './components/Layout';
import Login from './pages/Login';
import Dashboard from './pages/Dashboard';
import Agenda from './pages/Agenda';
import Clientes from './pages/Clientes';
import Receita from './pages/Receita';
import Financeiro from './pages/Financeiro';
import Atendimentos from './pages/Atendimentos';
import Configuracoes from './pages/Configuracoes';
import Servicos from './pages/Servicos';
import Horarios from './pages/Horarios';
import Reengajamento from './pages/Reengajamento';
import Estoque from './pages/Estoque';
import MeusHorarios from './pages/MeusHorarios';
import MeuPerfil from './pages/MeuPerfil';
import PaginaPublica from './pages/PaginaPublica';
import Privacidade from './pages/PaginaPublica/Privacidade';
import Inicio from './pages/Inicio';
import Relatorios from './pages/Relatorios';
import ErpFinanceiro from './pages/ErpFinanceiro';
import ErpEstoque from './pages/ErpEstoque';
import Assinaturas from './pages/Assinaturas';
import Crm from './pages/Crm';
import Prontuario from './pages/Prontuario';
import Recursos from './pages/Recursos';
import Unidades from './pages/Unidades';
import Auditoria from './pages/Auditoria';
import Portal from './pages/Portal';
import RespostaRegua from './pages/RespostaRegua';

// "/" lands each papel on a route their own menu actually shows —
// profissional has no Dashboard/Clientes item (req. §1).
function IndexRedirect() {
  const { usuario } = useAuth();
  const destino =
    usuario?.papel === 'profissional' ? '/agenda' : usuario?.papel === 'contador' ? '/erp/financeiro' : '/dashboard';
  return <Navigate to={destino} replace />;
}

// "/" is the product's front door: logged-out visitors get the landing
// page, logged-in staff go straight on to their papel's home route.
function Raiz() {
  const { usuario, loading } = useAuth();
  if (loading) return null;
  return usuario ? <IndexRedirect /> : <Inicio />;
}

function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <Routes>
          <Route path="/login" element={<Login />} />
          {/* Public salão page (req. módulo 14): no login, outside ProtectedRoute. */}
          <Route path="/s/:slug" element={<PaginaPublica />} />
          <Route path="/s/:slug/privacidade" element={<Privacidade />} />
          <Route path="/s/:slug/profissionais/:profissional" element={<PaginaPublica />} />
          {/* The client's own login/sign-up at one salão — separate from the staff /login. */}
          <Route path="/s/:slug/entrar" element={<PaginaPublica modoConta="entrar" />} />
          <Route path="/s/:slug/criar-conta" element={<PaginaPublica modoConta="cadastrar" />} />
          {/* Links da régua de WhatsApp (confirmação em um clique, NPS): sem login. */}
          <Route path="/r/:token" element={<RespostaRegua />} />
          <Route path="/" element={<Raiz />} />

          <Route element={<ProtectedRoute />}>
            <Route element={<Layout />}>
              <Route path="/dashboard" element={<Dashboard />} />
              <Route path="/agenda" element={<Agenda />} />
              <Route path="/atendimentos" element={<Atendimentos />} />
              <Route path="/clientes" element={<Clientes />} />
              <Route path="/reengajamento" element={<Reengajamento />} />
              <Route path="/receita" element={<Receita />} />
              <Route path="/financeiro" element={<Financeiro />} />
              <Route path="/relatorios" element={<Relatorios />} />
              <Route path="/estoque" element={<Estoque />} />
              <Route path="/meus-horarios" element={<MeusHorarios />} />
              <Route path="/meu-perfil" element={<MeuPerfil />} />
              <Route path="/servicos" element={<Servicos />} />
              <Route path="/horarios" element={<Horarios />} />
              <Route path="/configuracoes" element={<Configuracoes />} />
              <Route path="/erp/financeiro" element={<ErpFinanceiro />} />
              <Route path="/erp/estoque" element={<ErpEstoque />} />
              <Route path="/assinaturas" element={<Assinaturas />} />
              <Route path="/crm" element={<Crm />} />
              <Route path="/clientes/:id/prontuario" element={<Prontuario />} />
              <Route path="/recursos" element={<Recursos />} />
              <Route path="/unidades" element={<Unidades />} />
              <Route path="/auditoria" element={<Auditoria />} />
              <Route path="/portal" element={<Portal />} />
            </Route>
          </Route>

          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </BrowserRouter>
    </AuthProvider>
  );
}

export default App;
