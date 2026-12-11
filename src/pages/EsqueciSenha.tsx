import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../services/api';
import AuthShell from './auth/AuthShell';

const EsqueciSenha = () => {
  const [email, setEmail] = useState('');
  const [sentTo, setSentTo] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      await api.post('/auth/forgot-password', { email });
      setSentTo(email.trim());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível enviar o link');
    } finally {
      setLoading(false);
    }
  };

  return (
    <AuthShell
      headline={
        <>
          Recupere o acesso em <span>poucos passos</span>
        </>
      }
      tagline="Enviamos um link para o seu e-mail. Por ele você cria uma senha nova, e as sessões abertas em outros aparelhos são encerradas."
      title={sentTo ? 'Confira seu e-mail' : 'Esqueci minha senha'}
      subtitle={
        sentTo
          ? undefined
          : 'Informe o e-mail da sua conta e enviaremos um link para criar uma nova senha'
      }
      footer={<Link to="/">Voltar para o login</Link>}
    >
      {sentTo ? (
        <div className="vesk-auth-done" role="status">
          <i className="ti ti-mail-check" aria-hidden="true" />
          <p>
            Se existir uma conta para <strong>{sentTo}</strong>, o link chega em instantes. Ele vale por 1 hora.
          </p>
          <p className="vesk-auth-done-sub">Não chegou? Olhe a caixa de spam ou tente de novo em alguns minutos.</p>
          <button type="button" className="crm-btn-secondary" onClick={() => setSentTo('')}>
            Usar outro e-mail
          </button>
        </div>
      ) : (
        <form onSubmit={submit}>
          {error ? (
            <div className="vesk-login-error" role="alert">
              {error}
            </div>
          ) : null}
          <div className="vesk-field">
            <label htmlFor="fp_email">E-mail</label>
            <input
              id="fp_email"
              type="email"
              required
              autoComplete="email"
              placeholder="seu@email.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </div>
          <button type="submit" disabled={loading} className="crm-btn-primary vesk-login-submit">
            {loading ? <span className="vesk-spinner" aria-label="Enviando" /> : 'Enviar link'}
          </button>
        </form>
      )}
    </AuthShell>
  );
};

export default EsqueciSenha;
