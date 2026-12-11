import { useEffect, useState } from 'react';
import Modal from '../../components/crm/Modal';
import { api } from '../../services/api';
import type { Member } from './types';

type Props = {
  member: Member | null;
  members: Member[];
  currentUserId?: number;
  onClose: () => void;
  onRemoved: (member: Member) => void;
  onDeactivate: (member: Member) => void;
};

/** Remover alguém da equipe sem perder nada do CRM: os registros vão para outra pessoa ou ficam sem responsável. */
const RemoveMemberModal = ({ member, members, currentUserId, onClose, onRemoved, onDeactivate }: Props) => {
  const [transferTo, setTransferTo] = useState('');
  const [removing, setRemoving] = useState(false);
  const [error, setError] = useState('');

  const candidates = members.filter((m) => m.active && m.id !== member?.id);

  useEffect(() => {
    if (!member) return;
    setError('');
    setTransferTo(String(currentUserId ?? ''));
  }, [member, currentUserId]);

  if (!member) return null;

  const remove = async () => {
    setRemoving(true);
    setError('');
    try {
      const query = transferTo ? `?transferTo=${encodeURIComponent(transferTo)}` : '';
      await api.delete(`/users/${member.id}${query}`);
      onRemoved(member);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível remover');
    } finally {
      setRemoving(false);
    }
  };

  return (
    <Modal open title={`Remover ${member.name} da equipe`} onClose={onClose}>
      <div className="team-remove">
        <p>
          {member.name} perde o acesso na hora. Nenhum contato, negócio, atividade, proposta ou conversa é apagado.
        </p>
        {error ? (
          <div className="team-form-error" role="alert">
            {error}
          </div>
        ) : null}
        <div className="crm-field">
          <label htmlFor="rm_transfer">Passar os contatos, negócios e conversas de {member.name.split(' ')[0]} para</label>
          <select id="rm_transfer" value={transferTo} onChange={(e) => setTransferTo(e.target.value)}>
            {candidates.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
                {m.id === currentUserId ? ' (você)' : ''}
              </option>
            ))}
            <option value="">Ninguém (ficam sem responsável)</option>
          </select>
        </div>
        <div className="team-remove-alt">
          <i className="ti ti-info-circle" aria-hidden="true" />
          <span>
            Só quer bloquear o acesso por um tempo?{' '}
            <button type="button" className="team-link-btn" onClick={() => onDeactivate(member)}>
              Desative em vez de remover
            </button>
            . Dá para reativar depois, com tudo como estava.
          </span>
        </div>
        <div className="crm-form-actions">
          <button type="button" className="crm-btn-secondary" onClick={onClose} disabled={removing}>
            Cancelar
          </button>
          <button type="button" className="crm-btn-secondary crm-btn-danger" style={{ marginLeft: 'auto' }} onClick={() => void remove()} disabled={removing}>
            <i className="ti ti-user-minus" aria-hidden="true" />
            {removing ? 'Removendo…' : 'Remover da equipe'}
          </button>
        </div>
      </div>
    </Modal>
  );
};

export default RemoveMemberModal;
