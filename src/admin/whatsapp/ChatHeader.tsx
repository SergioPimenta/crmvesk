import ChatFunnelStepper from './ChatFunnelStepper';
import { initials, type WaConversation } from './types';

type Props = {
  active: WaConversation;
  isClosed: boolean;
  contactCompany: string | null;
  authUserId?: number | string;
  canTransfer: boolean;
  finishing: boolean;
  onBack: () => void;
  onTransfer: () => void;
  onFinish: () => void;
  /** Agendar um retorno com este contato (abre o formulário da Agenda já preenchido). */
  onSchedule: () => void;
  /** Abre o painel de contato/empresa dentro do próprio WhatsApp (sem sair da conversa). */
  onViewContact: () => void;
};

/** Cabeçalho da conversa: contato, responsável, ações e a régua do funil do negócio. */
const ChatHeader = ({
  active,
  isClosed,
  contactCompany,
  authUserId,
  canTransfer,
  finishing,
  onBack,
  onTransfer,
  onFinish,
  onSchedule,
  onViewContact,
}: Props) => {
  const responsavel = active.assignedTo
    ? active.assignedTo === String(authUserId)
      ? 'Com você'
      : `Com ${active.assignedToName || 'outro usuário'}`
    : 'Sem responsável';

  return (
    <div className="wa-chat-top">
      <div className="wa-chat-head">
        <button type="button" className="wa-chat-back" aria-label="Voltar para conversas" onClick={() => onBack()}>
          <i className="ti ti-arrow-left" aria-hidden="true" />
        </button>
        <div className="wa-avatar lg">{initials(active.nome)}</div>
        <div className="wa-chat-head-info">
          <div className="wa-chat-name">
            <span className="wa-chat-name-text">{active.nome}</span>
            {isClosed ? <span className="wa-attendance-badge">Finalizado</span> : null}
          </div>
          <div className="wa-chat-facts">
            <span>
              <i className="ti ti-phone" aria-hidden="true" />
              {active.phone}
            </span>
            {contactCompany && contactCompany !== '—' ? (
              <span>
                <i className="ti ti-building" aria-hidden="true" />
                {contactCompany}
              </span>
            ) : null}
            <span>
              <i className="ti ti-user-circle" aria-hidden="true" />
              {responsavel}
            </span>
          </div>
        </div>
        <div className="wa-chat-head-actions">
          {active.contatoId ? (
            <button type="button" className="crm-icon-btn" title="Ver contato" aria-label="Ver contato" onClick={onViewContact}>
              <i className="ti ti-address-book" aria-hidden="true" />
            </button>
          ) : null}
          <button type="button" className="crm-icon-btn" title="Agendar retorno" aria-label="Agendar retorno" onClick={onSchedule}>
            <i className="ti ti-calendar-plus" aria-hidden="true" />
          </button>
          <button
            type="button"
            className="crm-icon-btn"
            title="Transferir conversa"
            aria-label="Transferir conversa"
            onClick={() => onTransfer()}
            disabled={isClosed || !canTransfer}
          >
            <i className="ti ti-arrow-forward-up" aria-hidden="true" />
          </button>
          <button type="button" className="crm-btn-secondary wa-finish-btn" onClick={() => void onFinish()} disabled={finishing || isClosed}>
            <i className="ti ti-circle-check" aria-hidden="true" />
            <span>{finishing ? 'Finalizando…' : 'Finalizar atendimento'}</span>
          </button>
        </div>
      </div>
      {active.contatoId ? <ChatFunnelStepper contactId={String(active.contatoId)} /> : null}
    </div>
  );
};

export default ChatHeader;
