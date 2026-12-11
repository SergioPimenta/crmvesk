import { useEffect, useState } from 'react';
import CrmLayout from '../components/crm/CrmLayout';
import PasswordField from '../components/PasswordField';
import { useAuth, type Session, type User } from '../contexts/AuthContext';
import { api } from '../services/api';
import { ALL_PERMISSIONS, PERMISSION_LABELS } from '../utils/permissions';
import { initials } from './equipe/types';

const MeuPerfil = () => {
  const { user, can, login, updateUser } = useAuth();
  const [name, setName] = useState(user?.name ?? '');
  const [email, setEmail] = useState(user?.email ?? '');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [savingProfile, setSavingProfile] = useState(false);
  const [profileMsg, setProfileMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [repeat, setRepeat] = useState('');
  const [savingPassword, setSavingPassword] = useState(false);
  const [passwordMsg, setPasswordMsg] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    setName(user?.name ?? '');
    setEmail(user?.email ?? '');
  }, [user?.name, user?.email]);

  const emailChanged = email.trim().toLowerCase() !== (user?.email ?? '').toLowerCase();

  const saveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingProfile(true);
    setProfileMsg(null);
    try {
      const updated = await api.put<User>('/auth/me', {
        name: name.trim(),
        email: email.trim(),
        currentPassword: emailChanged ? confirmPassword : undefined,
      });
      updateUser(updated);
      setConfirmPassword('');
      setProfileMsg({ ok: true, text: 'Dados salvos.' });
    } catch (err) {
      setProfileMsg({ ok: false, text: err instanceof Error ? err.message : 'Não foi possível salvar' });
    } finally {
      setSavingProfile(false);
    }
  };

  const savePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setPasswordMsg(null);
    if (next !== repeat) {
      setPasswordMsg({ ok: false, text: 'A nova senha e a repetição não são iguais' });
      return;
    }
    setSavingPassword(true);
    try {
      const session = await api.put<Session>('/auth/me/password', { currentPassword: current, newPassword: next });
      login(session.token, session.user);
      setCurrent('');
      setNext('');
      setRepeat('');
      setPasswordMsg({ ok: true, text: 'Senha alterada. As sessões em outros aparelhos foram encerradas.' });
    } catch (err) {
      setPasswordMsg({ ok: false, text: err instanceof Error ? err.message : 'Não foi possível alterar a senha' });
    } finally {
      setSavingPassword(false);
    }
  };

  return (
    <CrmLayout>
      <div className="crm-page-header">
        <div>
          <h1 className="crm-page-title">Meu perfil</h1>
          <div className="crm-page-sub">Seus dados de acesso e o que o seu perfil permite fazer</div>
        </div>
      </div>

      <div className="me-grid">
        <section className="crm-card me-card">
          <div className="me-identity">
            <span className="team-avatar large" aria-hidden="true">
              {initials(user?.name)}
            </span>
            <div>
              <strong>{user?.name}</strong>
              <span>
                {user?.profileName}
                {user?.isOwner ? ' · Dono da conta' : ''}
              </span>
              <span>{user?.accountName}</span>
            </div>
          </div>

          <form className="crm-form" onSubmit={saveProfile}>
            <div className="crm-field" style={{ gridColumn: '1 / -1' }}>
              <label htmlFor="me_name">Nome</label>
              <input id="me_name" required maxLength={100} autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} />
            </div>
            <div className="crm-field" style={{ gridColumn: '1 / -1' }}>
              <label htmlFor="me_email">E-mail de acesso</label>
              <input
                id="me_email"
                type="email"
                required
                maxLength={100}
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </div>
            {emailChanged ? (
              <PasswordField
                className="crm-field me-span"
                label="Sua senha atual (para confirmar a troca de e-mail)"
                value={confirmPassword}
                onChange={setConfirmPassword}
                autoComplete="current-password"
              />
            ) : null}
            {profileMsg ? (
              <div className={profileMsg.ok ? 'team-notice me-span' : 'team-form-error me-span'} role="status">
                {profileMsg.text}
              </div>
            ) : null}
            <div className="crm-form-actions" style={{ gridColumn: '1 / -1' }}>
              <button type="submit" className="crm-btn-primary" style={{ marginLeft: 'auto' }} disabled={savingProfile}>
                {savingProfile ? 'Salvando…' : 'Salvar dados'}
              </button>
            </div>
          </form>
        </section>

        <section className="crm-card me-card">
          <h2 className="me-title">Trocar senha</h2>
          <form className="crm-form" onSubmit={savePassword}>
            <PasswordField className="crm-field me-span" label="Senha atual" value={current} onChange={setCurrent} autoComplete="current-password" />
            <PasswordField className="crm-field me-span" label="Nova senha" value={next} onChange={setNext} autoComplete="new-password" showStrength />
            <PasswordField className="crm-field me-span" label="Repita a nova senha" value={repeat} onChange={setRepeat} autoComplete="new-password" />
            {passwordMsg ? (
              <div className={passwordMsg.ok ? 'team-notice me-span' : 'team-form-error me-span'} role="status">
                {passwordMsg.text}
              </div>
            ) : null}
            <div className="crm-form-actions" style={{ gridColumn: '1 / -1' }}>
              <button type="submit" className="crm-btn-primary" style={{ marginLeft: 'auto' }} disabled={savingPassword}>
                {savingPassword ? 'Salvando…' : 'Trocar senha'}
              </button>
            </div>
          </form>
        </section>

        <section className="crm-card me-card me-access">
          <h2 className="me-title">O que você pode fazer</h2>
          <p className="me-muted">
            Perfil <strong>{user?.profileName}</strong>
            {user?.isOwner ? ': como dono da conta, você tem acesso total.' : '. Só um administrador da equipe pode mudar isso.'}
          </p>
          <ul className="team-perm-summary">
            {ALL_PERMISSIONS.map((key) => (
              <li key={key} className={can(key) ? 'on' : 'off'}>
                <i className={`ti ${can(key) ? 'ti-check' : 'ti-minus'}`} aria-hidden="true" />
                <span>{PERMISSION_LABELS[key]}</span>
                <span className="sr-only">{can(key) ? 'permitido' : 'não permitido'}</span>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </CrmLayout>
  );
};

export default MeuPerfil;
