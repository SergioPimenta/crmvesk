import { Routes, Route, Navigate } from 'react-router-dom';
import Login from './pages/Login';
import AceitarConvite from './pages/AceitarConvite';
import Dashboard from './admin/Dashboard';
import Contatos from './admin/Contatos';
import Empresas from './admin/Empresas';
import Pipeline from './admin/Pipeline';
import Agenda from './admin/Agenda';
import Emails from './admin/Emails';
import Relatorios from './admin/Relatorios';
import Sites from './admin/Sites';
import Propostas from './admin/Propostas';
import Integracoes from './admin/Integracoes';
import WhatsApp from './admin/WhatsApp';
import BotaoWhatsApp from './admin/BotaoWhatsApp';
import Scraping from './admin/Scraping';
import Usuarios from './admin/Usuarios';
import Fluxos from './admin/Fluxos';
import InstalarApp from './admin/InstalarApp';
import PrivateRoute from './components/PrivateRoute';
import GuestRoute from './components/GuestRoute';

function App() {
  return (
    <Routes>
      <Route element={<GuestRoute />}>
        <Route path="/" element={<Login />} />
      </Route>

      <Route path="/convite/:token" element={<AceitarConvite />} />

      <Route path="/admin" element={<PrivateRoute />}>
        <Route index element={<Navigate to="/admin/whatsapp" replace />} />
        <Route path="dashboard" element={<Dashboard />} />
        <Route path="contatos" element={<Contatos />} />
        <Route path="empresas" element={<Empresas />} />
        <Route path="pipeline" element={<Pipeline />} />
        <Route path="agenda" element={<Agenda />} />
        <Route path="emails" element={<Emails />} />
        <Route path="whatsapp" element={<WhatsApp />} />
        <Route path="botao-whatsapp" element={<BotaoWhatsApp />} />
        <Route path="relatorios" element={<Relatorios />} />
        <Route path="sites" element={<Sites />} />
        <Route path="propostas" element={<Propostas />} />
        <Route path="scraping" element={<Scraping />} />
        <Route path="integracoes" element={<Integracoes />} />
        <Route path="usuarios" element={<Usuarios />} />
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
  );
}

export default App;
