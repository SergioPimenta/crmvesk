import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useAuth, type Session } from '../contexts/AuthContext';
import { api } from '../services/api';
import AuthShell from './auth/AuthShell';
import PasswordField from '../components/PasswordField';

type InviteInfo = {
  name: string;
  email: string;
  status: string;
  expired: boolean;
  accountName: string;
  invitedByName: string;
  profileName: string;
};

const AceitarConvite = () => {
  const { token } = useParams<{ token: string }>();
  const { login } = useAuth();
  const navigate = useNavigate();

  const [invite, setInvite] = useState<InviteInfo | null>(null);
  const [loadError, setLoadError] = useState('');
  const [loading, setLoading] = useState(true);
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [submitError, setSubmitError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!token) return;
    (async () => {
      setLoading(true);
      setLoadError('');
      try {
        const data = await api.get<InviteInfo>(`/invites/${token}`);
        setInvite(data);
        setName(data.name);
      } catch (err) {
        setLoadError(err instanceof Error ? err.message : 'Convite não encontrado');
      } finally {
        setLoading(false);
      }
    })();
  }, [token]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token) return;
    if (password.length < 8) {
      setSubmitError('A senha precisa ter pelo menos 8 caracteres');
      return;
    }
    if (password !== confirmPassword) {
      setSubmitError('As senhas não são iguais');
      return;
    }
    setSubmitting(true);
    setSubmitError('');
    try {
      const response = await api.post<Session>(`/invites/${token}/accept`, { password, name: name.trim() });
      login(response.token, response.user);
      navigate('/admin', { replace: true });
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Erro ao aceitar convite');
    } finally {
      setSubmitting(false);
    }
  };

  const unavailable = invite && invite.status !== 'pending' ? 'Este convite já foi usado ou foi cancelado.' : invite?.expired ? 'Este convite expirou. Peça um novo a quem convidou você.' : '';

  return (
    <AuthShell
      headline={
        invite ? (
          <>
            Bem-vindo à equipe da <span>{invite.accountName}</span>
          </>
        ) : (
          <>
            Você foi convidado para o <span>VESK CRM</span>
          </>
        )
      }
      tagline={
        invite
          ? `${invite.invitedByName || 'O administrador'} convidou você como ${invite.profileName}. Crie sua senha para entrar.`
          : 'Crie sua senha para entrar no painel da equipe.'
      }
      title="Aceitar convite"
      subtitle={invite ? <>Sua conta será criada com <strong>{invite.email}</strong></> : 'Crie sua senha de acesso'}
      footer={
        <>
          Já tem conta? <Link to="/">Entrar</Link>
        </>
      }
    >
      {loading ? (
        <div className="kanban-empty" style={{ padding: 24 }}>
          Carregando convite…
        </div>
      ) : loadError ? (
        <div className="vesk-login-error" role="alert">
          {loadError}
        </div>
      ) : unavailable ? (
        <div className="vesk-login-error" role="alert">
          {unavailable}
        </div>
      ) : (
        <form onSubmit={handleSubmit}>
          {submitError ? (
            <div className="vesk-login-error" role="alert">
              {submitError}
            </div>
          ) : null}

          {invite ? (
            <div className="vesk-invite-profile">
              <i className="ti ti-shield-check" aria-hidden="true" />
              <span>
                Perfil de acesso: <strong>{invite.profileName}</strong>
              </span>
            </div>
          ) : null}

          <div className="vesk-field">
            <label htmlFor="ac_nome">Seu nome</label>
            <input
              id="ac_nome"
              required
              maxLength={100}
              autoComplete="name"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </div>
          <PasswordField label="Crie uma senha" value={password} onChange={setPassword} autoComplete="new-password" showStrength />
          <PasswordField
            label="Repita a senha"
            value={confirmPassword}
            onChange={setConfirmPassword}
            autoComplete="new-password"
          />

          <button type="submit" disabled={submitting} className="crm-btn-primary vesk-login-submit">
            {submitting ? <span className="vesk-spinner" aria-label="Carregando" /> : 'Entrar na equipe'}
          </button>
        </form>
      )}
    </AuthShell>
  );
};

export default AceitarConvite;
