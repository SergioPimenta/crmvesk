// Catálogo de permissões dos perfis de acesso. Cada chave precisa ser conferida no servidor (requirePerm/can);
// o front só esconde o que a pessoa não pode usar. Ao criar uma chave nova, inclua-a também em
// src/utils/permissions.ts e decida se os perfis padrão (DEFAULT_PROFILES) devem recebê-la.
export const PERMISSIONS = [
  {
    key: 'crm.view_all',
    group: 'Contatos e vendas',
    label: 'Ver os dados de toda a equipe',
    hint: 'Contatos, negócios, atividades e propostas de todos. Sem isso, cada pessoa vê só os próprios.',
  },
  { key: 'crm.delete', group: 'Contatos e vendas', label: 'Excluir contatos e negócios' },
  { key: 'crm.import', group: 'Contatos e vendas', label: 'Importar contatos', hint: 'Planilhas e busca de leads.' },
  { key: 'crm.pipelines', group: 'Contatos e vendas', label: 'Configurar funis e etapas' },
  { key: 'whatsapp.access', group: 'WhatsApp', label: 'Atender conversas' },
  {
    key: 'whatsapp.view_all',
    group: 'WhatsApp',
    label: 'Ver todas as conversas',
    hint: 'Sem isso, vê a fila sem responsável e as conversas atribuídas a ela.',
  },
  { key: 'whatsapp.broadcast', group: 'WhatsApp', label: 'Fazer disparos em massa' },
  {
    key: 'whatsapp.manage',
    group: 'WhatsApp',
    label: 'Configurar o WhatsApp',
    hint: 'Conectar o número e editar as respostas rápidas de toda a equipe.',
  },
  {
    key: 'settings.integrations',
    group: 'Administração',
    label: 'Integrações e automações',
    hint: 'Sites, formulários, botão de WhatsApp, fluxos e automações.',
  },
  {
    key: 'team.manage',
    group: 'Administração',
    label: 'Gerenciar a equipe',
    hint: 'Convidar pessoas, criar perfis de acesso e desativar acessos.',
  },
];

export const ALL_PERMISSIONS = PERMISSIONS.map((p) => p.key);
const KNOWN = new Set(ALL_PERMISSIONS);

// O que um usuário comum ("Usuário" do modelo antigo) já podia fazer antes dos perfis — é também o
// perfil "Vendedor" padrão. Usado como reserva quando alguém ainda não tem perfil gravado.
export const MEMBER_PERMISSIONS = ['crm.delete', 'crm.import', 'crm.pipelines', 'whatsapp.access', 'whatsapp.broadcast'];

export const DEFAULT_PROFILES = [
  {
    systemKey: 'admin',
    name: 'Administrador',
    description: 'Acesso total, inclusive equipe, integrações e configurações.',
    permissions: ALL_PERMISSIONS,
  },
  {
    systemKey: 'manager',
    name: 'Gestor',
    description: 'Acompanha e atende tudo da equipe, sem mexer nas configurações.',
    permissions: [
      'crm.view_all',
      'crm.delete',
      'crm.import',
      'crm.pipelines',
      'whatsapp.access',
      'whatsapp.view_all',
      'whatsapp.broadcast',
    ],
  },
  {
    systemKey: 'member',
    name: 'Vendedor',
    description: 'Cuida dos próprios contatos, negócios e conversas.',
    permissions: MEMBER_PERMISSIONS,
  },
];

/** Mantém só chaves conhecidas, sem repetição, na ordem do catálogo. */
export function sanitizePermissions(list) {
  const wanted = new Set((Array.isArray(list) ? list : []).filter((k) => KNOWN.has(k)));
  return ALL_PERMISSIONS.filter((k) => wanted.has(k));
}

export function parsePermissions(value) {
  if (Array.isArray(value)) return sanitizePermissions(value);
  if (typeof value === 'string') {
    try {
      return sanitizePermissions(JSON.parse(value));
    } catch {
      return [];
    }
  }
  return [];
}

/** Permissões quando o usuário ainda não tem perfil gravado (contas antigas ou perfil removido). */
export function fallbackPermissions(role) {
  return role === 'admin' ? [...ALL_PERMISSIONS] : [...MEMBER_PERMISSIONS];
}
