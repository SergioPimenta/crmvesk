import { useEffect, useState } from 'react';
import Modal from '../../components/crm/Modal';
import { api } from '../../services/api';
import type { AccessProfile, InviteResult } from './types';
import CopyButton from './CopyButton';

type Props = {
  open: boolean;
  profiles: AccessProfile[];
  workspaceName: string;
  onClose: () => void;
  onInvited: (result: InviteResult) => void;
};

const defaultProfileId = (profiles: AccessProfile[]) =>
  (profiles.find((p) => p.systemKey === 'member') ?? profiles.find((p) => !p.locked) ?? profiles[0])?.id ?? null;

const InviteModal = ({ open, profiles, workspaceName, onClose, onInvited }: Props) => {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [profileId, setProfileId] = useState<number | null>(null);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<InviteResult | null>(null);

  useEffect(() => {
    if (!open) return;
    setName('');
    setEmail('');
    setError('');
    setResult(null);
    setProfileId(defaultProfileId(profiles));
  }, [open, profiles]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSending(true);
    setError('');
    try {
      const data = await api.post<InviteResult>('/invites', { name: name.trim(), email: email.trim(), profileId });
      setResult(data);
      onInvited(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível criar o convite');
    } finally {
      setSending(false);
    }
  };

  if (result) {
    return (
      <Modal open={open} title="Convite criado" onClose={onClose}>
        <div className="team-invite-done">
          <div className={`team-invite-status${result.emailSent ? '' : ' warn'}`}>
            <i className={`ti ${result.emailSent ? 'ti-mail-check' : 'ti-mail-off'}`} aria-hidden="true" />
            <div>
              {result.emailSent ? (
                <>
                  Enviamos o convite para <strong>{result.invite.email}</strong>.
                </>
              ) : (
                <>
                  O convite foi criado, mas o e-mail não saiu ({result.emailError || 'falha no envio'}). Mande o link abaixo
                  para {result.invite.name}.
                </>
              )}
            </div>
          </div>
          <p className="team-invite-tip">
            Você também pode mandar o link direto pelo WhatsApp. Ele vale por 7 dias e só pode ser usado uma vez.
          </p>
          {result.invite.link ? (
            <div className="team-link-box">
              <input readOnly value={result.invite.link} aria-label="Link do convite" onFocus={(e) => e.target.select()} />
              <CopyButton text={result.invite.link} label="Copiar link" />
            </div>
          ) : null}
          <div className="crm-form-actions">
            <button type="button" className="crm-btn-secondary" onClick={() => setResult(null)}>
              Convidar outra pessoa
            </button>
            <button type="button" className="crm-btn-primary" style={{ marginLeft: 'auto' }} onClick={onClose}>
              Concluir
            </button>
          </div>
        </div>
      </Modal>
    );
  }

  return (
    <Modal
      open={open}
      title="Convidar para a equipe"
      description={`A pessoa recebe um e-mail para criar a própria senha e entra na equipe ${workspaceName || 'da sua empresa'} com o perfil escolhido.`}
      onClose={onClose}
      wide
    >
      <form className="crm-form" onSubmit={submit}>
        {error ? (
          <div className="team-form-error" role="alert" style={{ gridColumn: '1 / -1' }}>
            {error}
          </div>
        ) : null}
        <div className="crm-field">
          <label htmlFor="inv_name">Nome</label>
          <input id="inv_name" required maxLength={100} value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" />
        </div>
        <div className="crm-field">
          <label htmlFor="inv_email">E-mail</label>
          <input
            id="inv_email"
            type="email"
            required
            maxLength={100}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            autoComplete="off"
          />
        </div>

        <fieldset className="team-profile-picker" style={{ gridColumn: '1 / -1' }}>
          <legend>Perfil de acesso</legend>
          {profiles.map((p) => (
            <label key={p.id} className={`team-profile-option${profileId === p.id ? ' selected' : ''}`}>
              <input
                type="radio"
                name="inv_profile"
                value={p.id}
                checked={profileId === p.id}
                onChange={() => setProfileId(p.id)}
              />
              <span className="team-profile-option-body">
                <strong>
                  {p.name}
                  {p.locked ? <i className="ti ti-lock" aria-label="Acesso total" /> : null}
                </strong>
                <span>{p.description || `${p.permissions.length} permissões`}</span>
              </span>
            </label>
          ))}
        </fieldset>

        <div className="crm-form-actions" style={{ gridColumn: '1 / -1' }}>
          <button type="button" className="crm-btn-secondary" onClick={onClose} disabled={sending}>
            Cancelar
          </button>
          <button type="submit" className="crm-btn-primary" style={{ marginLeft: 'auto' }} disabled={sending || !profileId}>
            <i className="ti ti-send" aria-hidden="true" />
            {sending ? 'Enviando…' : 'Enviar convite'}
          </button>
        </div>
      </form>
    </Modal>
  );
};

export default InviteModal;
