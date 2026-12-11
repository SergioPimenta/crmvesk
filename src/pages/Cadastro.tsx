import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth, type Session } from '../contexts/AuthContext';
import { api } from '../services/api';
import AuthShell from './auth/AuthShell';
import PasswordField from '../components/PasswordField';

const steps = [
  { icon: 'ti-building-store', title: 'Crie a conta da sua empresa', desc: 'Leva um minuto. O ambiente começa vazio, só seu.' },
  { icon: 'ti-brand-whatsapp', title: 'Conecte o WhatsApp', desc: 'Pela API oficial da Meta, direto nas Integrações.' },
  { icon: 'ti-users-plus', title: 'Convide a equipe', desc: 'Cada pessoa com o perfil de acesso que você escolher.' },
];

const Cadastro = () => {
  const { login } = useAuth();
  const navigate = useNavigate();
  const [form, setForm] = useState({ name: '', company: '', email: '', password: '', website: '' });
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const set = (key: keyof typeof form) => (value: string) => setForm((f) => ({ ...f, [key]: value }));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (form.password.length < 8) {
      setError('A senha precisa ter pelo menos 8 caracteres');
      return;
    }
    setLoading(true);
    try {
      const session = await api.post<Session>('/auth/register', form);
      login(session.token, session.user);
      navigate('/admin/dashboard', { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível criar a conta');
    } finally {
      setLoading(false);
    }
  };

  return (
    <AuthShell
      headline={
        <>
          Comece a vender pelo <span>WhatsApp</span> com a sua equipe
        </>
      }
      tagline="Contatos, funil de vendas e conversas num só lugar. Sua empresa ganha um ambiente próprio, separado de todas as outras."
      aside={
        <ol className="vesk-signup-steps">
          {steps.map((s) => (
            <li key={s.title}>
              <span className="vesk-login-feature-icon">
                <i className={`ti ${s.icon}`} aria-hidden="true" />
              </span>
              <div>
                <strong>{s.title}</strong>
                <span>{s.desc}</span>
              </div>
            </li>
          ))}
        </ol>
      }
      title="Criar conta"
      subtitle="Você será o administrador da conta da sua empresa"
      footer={
        <>
          Já tem conta? <Link to="/">Entrar</Link>
        </>
      }
    >
      <form onSubmit={submit} noValidate={false}>
        {error ? (
          <div className="vesk-login-error" role="alert">
            {error}
          </div>
        ) : null}

        <div className="vesk-field">
          <label htmlFor="su_name">Seu nome</label>
          <input
            id="su_name"
            required
            maxLength={100}
            autoComplete="name"
            value={form.name}
            onChange={(e) => set('name')(e.target.value)}
          />
        </div>
        <div className="vesk-field">
          <label htmlFor="su_company">Nome da empresa</label>
          <input
            id="su_company"
            required
            maxLength={120}
            autoComplete="organization"
            value={form.company}
            onChange={(e) => set('company')(e.target.value)}
          />
        </div>
        <div className="vesk-field">
          <label htmlFor="su_email">E-mail de trabalho</label>
          <input
            id="su_email"
            type="email"
            required
            maxLength={100}
            autoComplete="email"
            placeholder="voce@empresa.com.br"
            value={form.email}
            onChange={(e) => set('email')(e.target.value)}
          />
        </div>
        <PasswordField label="Senha" value={form.password} onChange={set('password')} autoComplete="new-password" showStrength />

        {/* Campo invisível contra robôs: pessoas não veem nem preenchem. */}
        <div className="vesk-hp" aria-hidden="true">
          <label htmlFor="su_website">Site</label>
          <input
            id="su_website"
            tabIndex={-1}
            autoComplete="off"
            value={form.website}
            onChange={(e) => set('website')(e.target.value)}
          />
        </div>

        <button type="submit" disabled={loading} className="crm-btn-primary vesk-login-submit">
          {loading ? <span className="vesk-spinner" aria-label="Criando conta" /> : 'Criar conta da empresa'}
        </button>
      </form>
    </AuthShell>
  );
};

export default Cadastro;
