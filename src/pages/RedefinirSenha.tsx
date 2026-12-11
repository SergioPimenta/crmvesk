import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useAuth, type Session } from '../contexts/AuthContext';
import { api } from '../services/api';
import AuthShell from './auth/AuthShell';
import PasswordField from '../components/PasswordField';

const RedefinirSenha = () => {
  const { token } = useParams<{ token: string }>();
  const { login } = useAuth();
  const navigate = useNavigate();
  const [info, setInfo] = useState<{ name: string; email: string } | null>(null);
  const [loadError, setLoadError] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!token) return;
    api
      .get<{ name: string; email: string }>(`/auth/reset-password/${token}`)
      .then(setInfo)
      .catch((err) => setLoadError(err instanceof Error ? err.message : 'Link inválido'));
  }, [token]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (password !== confirm) {
      setError('As senhas não são iguais');
      return;
    }
    setSaving(true);
    try {
      const session = await api.post<Session>(`/auth/reset-password/${token}`, { password });
      login(session.token, session.user);
      navigate('/admin', { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível salvar a senha');
    } finally {
      setSaving(false);
    }
  };

  return (
    <AuthShell
      headline={
        <>
          Crie uma senha <span>nova</span>
        </>
      }
      tagline="Ao salvar, você entra direto no painel e as sessões abertas em outros aparelhos são encerradas."
      title="Nova senha"
      subtitle={info ? <>Para {info.email}</> : undefined}
      footer={<Link to="/">Voltar para o login</Link>}
    >
      {loadError ? (
        <div className="vesk-auth-done">
          <div className="vesk-login-error" role="alert">
            {loadError}
          </div>
          <Link to="/esqueci-senha" className="crm-btn-primary vesk-login-submit">
            Pedir um link novo
          </Link>
        </div>
      ) : !info ? (
        <div className="kanban-empty" style={{ padding: 24 }}>
          Conferindo o link…
        </div>
      ) : (
        <form onSubmit={submit}>
          {error ? (
            <div className="vesk-login-error" role="alert">
              {error}
            </div>
          ) : null}
          <PasswordField label="Nova senha" value={password} onChange={setPassword} autoComplete="new-password" showStrength />
          <PasswordField label="Repita a nova senha" value={confirm} onChange={setConfirm} autoComplete="new-password" />
          <button type="submit" disabled={saving} className="crm-btn-primary vesk-login-submit">
            {saving ? <span className="vesk-spinner" aria-label="Salvando" /> : 'Salvar e entrar'}
          </button>
        </form>
      )}
    </AuthShell>
  );
};

export default RedefinirSenha;
