import { lazy, Suspense } from 'react';
import { Routes, Route, Navigate } from 'react-router-dom';
import Login from './pages/Login';
import PrivateRoute from './components/PrivateRoute';
import GuestRoute from './components/GuestRoute';
import { AdminHome, RequirePerm } from './components/RequirePerm';

const AceitarConvite = lazy(() => import('./pages/AceitarConvite'));
const Dashboard = lazy(() => import('./admin/Dashboard'));
const Contatos = lazy(() => import('./admin/Contatos'));
const Pipeline = lazy(() => import('./admin/Pipeline'));
const Agenda = lazy(() => import('./admin/Agenda'));
const Emails = lazy(() => import('./admin/Emails'));
const Sites = lazy(() => import('./admin/Sites'));
const Propostas = lazy(() => import('./admin/Propostas'));
const Integracoes = lazy(() => import('./admin/Integracoes'));
const WhatsApp = lazy(() => import('./admin/WhatsApp'));
const BotaoWhatsApp = lazy(() => import('./admin/BotaoWhatsApp'));
const Scraping = lazy(() => import('./admin/Scraping'));
const Equipe = lazy(() => import('./admin/Equipe'));
const MeuPerfil = lazy(() => import('./admin/MeuPerfil'));
const Cadastro = lazy(() => import('./pages/Cadastro'));
const EsqueciSenha = lazy(() => import('./pages/EsqueciSenha'));
const RedefinirSenha = lazy(() => import('./pages/RedefinirSenha'));
const Fluxos = lazy(() => import('./admin/Fluxos'));
const InstalarApp = lazy(() => import('./admin/InstalarApp'));

// Cada página do CRM é baixada só quando aberta: a primeira carga (login) fica bem menor.
function PageLoading() {
  return <div className="page-loading" role="status" aria-label="Carregando" />;
}

function App() {
  return (
    <Suspense fallback={<PageLoading />}>
      <Routes>
        <Route element={<GuestRoute />}>
          <Route path="/" element={<Login />} />
          <Route path="/cadastro" element={<Cadastro />} />
          <Route path="/esqueci-senha" element={<EsqueciSenha />} />
        </Route>

        <Route path="/convite/:token" element={<AceitarConvite />} />
        <Route path="/redefinir-senha/:token" element={<RedefinirSenha />} />

        <Route path="/admin" element={<PrivateRoute />}>
          <Route index element={<AdminHome />} />
          <Route path="dashboard" element={<Dashboard />} />
          <Route path="contatos" element={<Contatos />} />
          <Route path="empresas" element={<Navigate to="/admin/dashboard" replace />} />
          <Route path="pipeline" element={<Pipeline />} />
          <Route path="agenda" element={<Agenda />} />
          <Route path="emails" element={<Emails />} />
          <Route
            path="whatsapp"
            element={
              <RequirePerm perm="whatsapp.access">
                <WhatsApp />
              </RequirePerm>
            }
          />
          <Route path="botao-whatsapp" element={<BotaoWhatsApp />} />
          <Route path="relatorios" element={<Navigate to="/admin/dashboard" replace />} />
          <Route
            path="sites"
            element={
              <RequirePerm perm="settings.integrations">
                <Sites />
              </RequirePerm>
            }
          />
          <Route path="propostas" element={<Propostas />} />
          <Route
            path="scraping"
            element={
              <RequirePerm perm="crm.import">
                <Scraping />
              </RequirePerm>
            }
          />
          <Route path="integracoes" element={<Integracoes />} />
          <Route path="equipe" element={<Equipe />} />
          <Route path="usuarios" element={<Navigate to="/admin/equipe" replace />} />
          <Route path="perfil" element={<MeuPerfil />} />
          <Route path="fluxos" element={<Fluxos />} />
          <Route path="instalar-app" element={<InstalarApp />} />
        </Route>

        <Route
          path="*"
          element={
            <div
              style={{
                minHeight: '100vh',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                background: 'var(--vesk-bg, #0e0e0f)',
                color: 'var(--vesk-text, #f0ede8)',
                fontFamily: 'var(--font-head, sans-serif)',
                fontSize: 20,
                fontWeight: 700,
              }}
            >
              404 — Página não encontrada
            </div>
          }
        />
      </Routes>
    </Suspense>
  );
}

export default App;
