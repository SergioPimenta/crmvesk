import Modal from '../../components/crm/Modal';
import type { WaConversation } from './types';

type Props = {
  open: boolean;
  chats: WaConversation[];
  finishing: boolean;
  onClose: () => void;
  onConfirm: () => void;
};

/** Confirmação da finalização em massa. */
const BulkFinishModal = ({ open, chats, finishing, onClose, onConfirm }: Props) => {
  const total = chats.length;
  const unread = chats.filter((c) => c.unread > 0).length;
  const label = total === 1 ? '1 conversa' : `${total} conversas`;

  return (
    <Modal open={open && total > 0} title={`Finalizar ${label}?`} onClose={onClose}>
      <p className="wa-bulk-confirm-text">
        {total === 1 ? 'Ela vai' : 'Elas vão'} para Finalizadas. Nenhuma conversa ou mensagem é apagada e nada é enviado aos
        contatos.
      </p>
      <p className="wa-bulk-confirm-text">
        Se um contato escrever de novo, a conversa volta para Aguardando, sem responsável, e a mensagem de boas-vindas pode
        ser enviada caso esteja ligada.
      </p>
      {unread > 0 ? (
        <p className="wa-bulk-confirm-text wa-bulk-confirm-warn">
          {unread === 1 ? '1 delas tem mensagem não lida.' : `${unread} delas têm mensagens não lidas.`}
        </p>
      ) : null}
      <div className="wa-bulk-confirm-actions">
        <button type="button" className="crm-btn-secondary" onClick={onClose} disabled={finishing}>
          Cancelar
        </button>
        <button type="button" className="crm-btn-primary" onClick={onConfirm} disabled={finishing}>
          {finishing ? 'Finalizando…' : `Finalizar ${label}`}
        </button>
      </div>
    </Modal>
  );
};

export default BulkFinishModal;
