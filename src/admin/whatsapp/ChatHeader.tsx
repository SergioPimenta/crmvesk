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
  pinned: boolean;
  onTogglePin: () => void;
  /** Abre o cadastro rápido (só aparece para quem ainda não está nos contatos). */
  onRegisterContact: () => void;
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
  pinned,
  onTogglePin,
  onRegisterContact,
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
          <button
            type="button"
            className={`crm-icon-btn wa-pin-btn${pinned ? ' active' : ''}`}
            title={pinned ? 'Desafixar conversa' : 'Fixar conversa no topo da lista'}
            aria-label={pinned ? 'Desafixar conversa' : 'Fixar conversa'}
            aria-pressed={pinned}
            onClick={onTogglePin}
          >
            <i className={`ti ${pinned ? 'ti-pinned-filled' : 'ti-pin'}`} aria-hidden="true" />
          </button>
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
      {active.contatoId ? (
        <ChatFunnelStepper contactId={String(active.contatoId)} />
      ) : (
        <div className="wa-unregistered">
          <i className="ti ti-user-question" aria-hidden="true" />
          <span>Este número ainda não está nos seus contatos.</span>
          <button type="button" className="crm-btn-primary wa-register-btn" onClick={onRegisterContact}>
            <i className="ti ti-user-plus" aria-hidden="true" />
            Cadastrar contato
          </button>
        </div>
      )}
    </div>
  );
};

export default ChatHeader;
