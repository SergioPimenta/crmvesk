import type { ContactStage, ContactType } from '../../contexts/CrmDataContext';

export const PAGE_SIZE = 50;

export type ContactTab = 'Todos' | 'Contatados' | ContactType;

/** Estado do formulário de contato (usado pelos modais de criar e editar). */
export type ContactFormState = {
  nome: string;
  email: string;
  telefone: string;
  site: string;
  tipo: ContactType;
  etapa: ContactStage;
  pipelineId: string;
  stageKey: string;
};

export type ContactFilters = { etapa: string; origem: string; ordem: 'recentes' | 'antigos' | 'nome' };

export const DEFAULT_FILTERS: ContactFilters = { etapa: '', origem: '', ordem: 'recentes' };

/** Os valores são os aceitos por /crm/contacts?origem=... */
export const ORIGIN_OPTIONS = [
  { value: 'maps', label: 'Google Maps' },
  { value: 'planilha', label: 'Planilha' },
  { value: 'formulario', label: 'Formulário do site' },
  { value: 'botao', label: 'Botão WhatsApp' },
  { value: 'whatsapp', label: 'Conversa do WhatsApp' },
  { value: 'manual', label: 'Manual' },
];

export type TeamMember = { id: number; name: string; role: string; active: boolean };

export const emptyContactForm = (pipelineId: string): ContactFormState => ({
  nome: '',
  email: '',
  telefone: '',
  site: '',
  tipo: 'Lead',
  etapa: 'Prospecção',
  pipelineId,
  stageKey: '',
});
