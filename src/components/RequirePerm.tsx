import type { ReactNode } from 'react';
import { Navigate } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import type { Permission } from '../utils/permissions';

/** Página que depende de uma permissão do perfil de acesso: sem ela, vai para o painel. */
export const RequirePerm = ({ perm, children }: { perm: Permission; children: ReactNode }) => {
  const { can } = useAuth();
  return can(perm) ? <>{children}</> : <Navigate to="/admin/dashboard" replace />;
};

/** Tela inicial: as conversas para quem atende o WhatsApp; o painel para os demais. */
export const AdminHome = () => {
  const { can } = useAuth();
  return <Navigate to={can('whatsapp.access') ? '/admin/whatsapp' : '/admin/dashboard'} replace />;
};
