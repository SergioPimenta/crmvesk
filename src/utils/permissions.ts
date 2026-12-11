// Espelho do catálogo do servidor (server/utils/permissions.js). O servidor confere tudo; aqui só
// escondemos o que a pessoa não pode usar.
export type Permission =
  | 'crm.view_all'
  | 'crm.delete'
  | 'crm.import'
  | 'crm.pipelines'
  | 'whatsapp.access'
  | 'whatsapp.view_all'
  | 'whatsapp.broadcast'
  | 'whatsapp.manage'
  | 'settings.integrations'
  | 'team.manage';

export const ALL_PERMISSIONS: Permission[] = [
  'crm.view_all',
  'crm.delete',
  'crm.import',
  'crm.pipelines',
  'whatsapp.access',
  'whatsapp.view_all',
  'whatsapp.broadcast',
  'whatsapp.manage',
  'settings.integrations',
  'team.manage',
];

// Usuário antigo sem a lista de permissões salva no navegador: mesmo critério do servidor.
export const MEMBER_PERMISSIONS: Permission[] = [
  'crm.delete',
  'crm.import',
  'crm.pipelines',
  'whatsapp.access',
  'whatsapp.broadcast',
];

export type PermissionInfo = { key: Permission; group: string; label: string; hint?: string };

/** Rótulos curtos para mostrar à própria pessoa o que o perfil dela permite (tela Meu perfil). */
export const PERMISSION_LABELS: Record<Permission, string> = {
  'crm.view_all': 'Ver os dados de toda a equipe',
  'crm.delete': 'Excluir contatos e negócios',
  'crm.import': 'Importar contatos',
  'crm.pipelines': 'Configurar funis e etapas',
  'whatsapp.access': 'Atender conversas',
  'whatsapp.view_all': 'Ver todas as conversas',
  'whatsapp.broadcast': 'Fazer disparos em massa',
  'whatsapp.manage': 'Configurar o WhatsApp',
  'settings.integrations': 'Integrações e automações',
  'team.manage': 'Gerenciar a equipe',
};
