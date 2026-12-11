import { ReactNode, useEffect, useRef, useState } from 'react';
import { useAuth } from '../../contexts/AuthContext';
import { NavLink, useNavigate, useLocation } from 'react-router-dom';
import { useCrmData, isEmailUnread } from '../../contexts/CrmDataContext';
import NotificationMenu from './NotificationMenu';
import SettingsMenu from './SettingsMenu';
import { prefetchMainPages } from '../../utils/prefetchPages';
import type { Permission } from '../../utils/permissions';

interface CrmLayoutProps {
  children: ReactNode;
}

type NavEntry = {
  to: string;
  icon: string;
  label: string;
  count?: number;
  /** Contagem que pede atenção imediata (ex.: conversas não lidas) — usa a cor de alerta. */
  urgent?: boolean;
  /** Só aparece para quem tem a permissão no perfil de acesso. */
  perm?: Permission;
};

const NavEntryLink = ({ entry, variant }: { entry: NavEntry; variant: 'rail' | 'menu' }) => (
  <NavLink
    to={entry.to}
    className={({ isActive }) => `${variant === 'rail' ? 'crm-nav-item' : 'crm-more-item'}${isActive ? ' active' : ''}`}
    title={entry.label}
  >
    <span className="crm-nav-icon">
      <i className={`ti ${entry.icon}`} aria-hidden="true" />
      {entry.count ? (
        <span className={`nav-count${entry.urgent ? ' urgent' : ''}`} aria-label={`${entry.count} pendentes`}>
          {entry.count > 99 ? '99+' : entry.count}
        </span>
      ) : null}
    </span>
    <span className="crm-nav-text">{entry.label}</span>
  </NavLink>
);

const getInitials = (name?: string) => {
  if (!name) return 'VS';
  const parts = name.trim().split(/\s+/);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
  }
  return name.slice(0, 2).toUpperCase();
};

const CrmLayout = ({ children }: CrmLayoutProps) => {
  const { user, logout, can } = useAuth();
  const { contacts, emails, whatsappUnread } = useCrmData();
  const navigate = useNavigate();
  const location = useLocation();
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  const contatosPendentes = contacts.filter((c) => c.precisaFollowUp).length;
  const emailsPendentes = emails.filter((e) => isEmailUnread(e.status)).length;

  // O dia a dia de vendas: conversa → funil → contato → agenda → proposta.
  const principais: NavEntry[] = [
    { to: '/admin/whatsapp', icon: 'ti-brand-whatsapp', label: 'Conversas', count: whatsappUnread, urgent: true, perm: 'whatsapp.access' },
    { to: '/admin/pipeline', icon: 'ti-layout-kanban', label: 'Funil' },
    { to: '/admin/contatos', icon: 'ti-users', label: 'Contatos', count: contatosPendentes },
    { to: '/admin/agenda', icon: 'ti-calendar', label: 'Agenda' },
    { to: '/admin/propostas', icon: 'ti-file-text', label: 'Propostas' },
    { to: '/admin/dashboard', icon: 'ti-chart-pie', label: 'Painel' },
  ];

  const todosGrupos: { titulo: string; itens: NavEntry[] }[] = [
    {
      titulo: 'Relacionamento',
      itens: [
        { to: '/admin/empresas', icon: 'ti-building', label: 'Empresas' },
        { to: '/admin/emails', icon: 'ti-mail', label: 'E-mails', count: emailsPendentes },
        { to: '/admin/relatorios', icon: 'ti-chart-bar', label: 'Relatórios' },
      ],
    },
    {
      titulo: 'Ferramentas',
      itens: [
        { to: '/admin/scraping', icon: 'ti-map-pin', label: 'Buscar leads' },
        { to: '/admin/fluxos', icon: 'ti-robot', label: 'Fluxos', perm: 'settings.integrations' },
        { to: '/admin/integracoes', icon: 'ti-plug-connected', label: 'Integrações', perm: 'whatsapp.manage' },
        { to: '/admin/equipe', icon: 'ti-user-cog', label: 'Equipe', perm: 'team.manage' },
        { to: '/admin/instalar-app', icon: 'ti-device-mobile-down', label: 'Baixar app' },
      ],
    },
  ];
  const grupos = todosGrupos
    .map((g) => ({ ...g, itens: g.itens.filter((i) => !i.perm || can(i.perm)) }))
    .filter((g) => g.itens.length > 0);

  const emPaginaDoMais = grupos.some((g) => g.itens.some((i) => location.pathname.startsWith(i.to)));
  const pendentesNoMais = grupos.reduce((n, g) => n + g.itens.reduce((m, i) => m + (i.count ?? 0), 0), 0);
  const [maisAberto, setMaisAberto] = useState(false);
  const maisRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    prefetchMainPages();
  }, []);

  // Fecha o menu mobile e o painel "Mais" ao trocar de rota.
  useEffect(() => {
    setMobileNavOpen(false);
    setMaisAberto(false);
  }, [location.pathname]);

  useEffect(() => {
    if (!maisAberto) return undefined;
    const onPointer = (e: MouseEvent) => {
      if (maisRef.current && !maisRef.current.contains(e.target as Node)) setMaisAberto(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMaisAberto(false);
    };
    document.addEventListener('mousedown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [maisAberto]);

  const handleLogout = () => {
    logout();
    navigate('/');
  };

  return (
    <div className="crm-root" role="main" aria-label="VESK CRM — painel principal">
      <h2 className="sr-only">VESK CRM — painel de controle de relacionamento com clientes</h2>

      <div className="crm-topbar">
        <button
          type="button"
          className="crm-hamburger"
          aria-label="Abrir menu de navegação"
          aria-expanded={mobileNavOpen}
          onClick={() => setMobileNavOpen((v) => !v)}
        >
          <i className={`ti ${mobileNavOpen ? 'ti-x' : 'ti-menu-2'}`} aria-hidden="true" />
        </button>
        <div className="crm-logo">
          <img src="/logo-mark.svg" className="crm-logo-img" alt="" aria-hidden="true" />
          VESK <span>CRM</span>
        </div>
        <div className="crm-badge">Beta</div>
        <div className="crm-search">
          <i className="ti ti-search si" aria-hidden="true" />
          <input type="text" placeholder="Buscar contato, empresa…" aria-label="Buscar" />
        </div>
        <div className="crm-topbar-actions">
          <NotificationMenu />
          <SettingsMenu />
          <button
            type="button"
            className="crm-avatar"
            title="Meu perfil"
            aria-label="Meu perfil"
            onClick={() => navigate('/admin/perfil')}
          >
            {getInitials(user?.name)}
          </button>
        </div>
      </div>

      <div className="crm-body">
        <div
          className={`crm-nav-backdrop${mobileNavOpen ? ' open' : ''}`}
          onClick={() => setMobileNavOpen(false)}
          aria-hidden="true"
        />
        <nav className={`crm-sidebar${mobileNavOpen ? ' open' : ''}`} aria-label="Menu principal">
          <div className="crm-nav-section">
            {principais.filter((e) => !e.perm || can(e.perm)).map((entry) => (
              <NavEntryLink key={entry.to} entry={entry} variant="rail" />
            ))}

            <div className="crm-more" ref={maisRef}>
              <button
                type="button"
                className={`crm-nav-item${emPaginaDoMais || maisAberto ? ' active' : ''}`}
                aria-expanded={maisAberto}
                aria-haspopup="true"
                onClick={() => setMaisAberto((v) => !v)}
                title="Mais páginas"
              >
                <span className="crm-nav-icon">
                  <i className="ti ti-grid-dots" aria-hidden="true" />
                  {pendentesNoMais > 0 ? <span className="nav-count">{pendentesNoMais}</span> : null}
                </span>
                <span className="crm-nav-text">Mais</span>
              </button>

              {maisAberto ? (
                <div className="crm-more-panel" role="menu" aria-label="Mais páginas">
                  {grupos.map((g) => (
                    <div key={g.titulo} className="crm-more-group">
                      <div className="crm-more-title">{g.titulo}</div>
                      {g.itens.map((entry) => (
                        <NavEntryLink key={entry.to} entry={entry} variant="menu" />
                      ))}
                    </div>
                  ))}
                </div>
              ) : null}
            </div>
          </div>

          <div className="crm-sidebar-bottom">
            <button type="button" className="crm-nav-item" title="Suporte">
              <span className="crm-nav-icon">
                <i className="ti ti-help-circle" aria-hidden="true" />
              </span>
              <span className="crm-nav-text">Suporte</span>
            </button>
            <button type="button" className="crm-nav-item" onClick={handleLogout} title="Sair">
              <span className="crm-nav-icon">
                <i className="ti ti-logout" aria-hidden="true" />
              </span>
              <span className="crm-nav-text">Sair</span>
            </button>
          </div>
        </nav>

        <main className="crm-main">{children}</main>
      </div>
    </div>
  );
};

export default CrmLayout;
