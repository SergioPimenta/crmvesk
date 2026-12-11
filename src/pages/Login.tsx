import { useState, useEffect } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth, type Session } from '../contexts/AuthContext';
import { api } from '../services/api';
import AuthShell from './auth/AuthShell';
import PasswordField from '../components/PasswordField';

const features = [
  { icon: 'ti-brand-whatsapp', title: 'WhatsApp oficial (Meta API)', desc: 'Envie e receba mensagens, áudios e mídia direto do CRM' },
  { icon: 'ti-trending-up', title: 'Pipeline visual de vendas', desc: 'Funis personalizáveis em formato kanban, por etapa' },
  { icon: 'ti-broadcast', title: 'Disparos em massa segmentados', desc: 'Grupos de contatos e modelos aprovados pela Meta' },
  { icon: 'ti-users-group', title: 'Equipe com perfis de acesso', desc: 'Cada pessoa vê e faz só o que o perfil dela permite' },
  { icon: 'ti-device-mobile-down', title: 'Aplicativo instalável (PWA)', desc: 'Acesse do computador ou celular como um app nativo' },
  { icon: 'ti-chart-bar', title: 'Dashboard de métricas', desc: 'Conversão, funil e desempenho em um só lugar' },
];

const Login = () => {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [isLoading, setIsLoading] = useState(false);

  const { login, user } = useAuth();
  const navigate = useNavigate();

  useEffect(() => {
    if (sessionStorage.getItem('session_expired')) {
      sessionStorage.removeItem('session_expired');
      setError('Sua sessão expirou. Faça login novamente.');
    }
  }, []);

  useEffect(() => {
    if (user) {
      navigate('/admin', { replace: true });
    }
  }, [user, navigate]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setIsLoading(true);

    try {
      const response = await api.post<Session>('/auth/login', { email, password });
      login(response.token, response.user);
      navigate('/admin');
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Erro ao efetuar login');
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <AuthShell
      headline={
        <>
          O CRM completo para vender mais pelo <span>WhatsApp</span>
        </>
      }
      tagline="Contatos, funil de vendas e conversas do WhatsApp — tudo em um só lugar, com a API oficial da Meta."
      aside={
        <ul className="vesk-login-features">
          {features.map((f) => (
            <li key={f.title}>
              <span className="vesk-login-feature-icon">
                <i className={`ti ${f.icon}`} aria-hidden="true" />
              </span>
              <div>
                <strong>{f.title}</strong>
                <span>{f.desc}</span>
              </div>
            </li>
          ))}
        </ul>
      }
      title="Bem-vindo de volta"
      subtitle="Entre com seu e-mail e senha para acessar o painel"
      footer={
        <>
          Ainda não tem conta? <Link to="/cadastro">Criar conta da empresa</Link>
        </>
      }
    >
      <form onSubmit={handleLogin}>
        {error ? (
          <div className="vesk-login-error" role="alert">
            {error}
          </div>
        ) : null}

        <div className="vesk-field">
          <label htmlFor="email">E-mail</label>
          <input
            id="email"
            type="email"
            required
            autoComplete="email"
            placeholder="seu@email.com"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </div>

        <PasswordField
          id="password"
          label="Senha"
          value={password}
          onChange={setPassword}
          autoComplete="current-password"
          labelAside={
            <Link to="/esqueci-senha" className="pw-forgot">
              Esqueci minha senha
            </Link>
          }
        />

        <button type="submit" disabled={isLoading} className="crm-btn-primary vesk-login-submit">
          {isLoading ? (
            <span className="vesk-spinner" aria-label="Carregando" />
          ) : (
            <>
              <i className="ti ti-login" style={{ fontSize: 15 }} aria-hidden="true" />
              Entrar no painel
            </>
          )}
        </button>
      </form>

      <div className="vesk-login-trust">
        <i className="ti ti-lock" aria-hidden="true" />
        Conexão segura e criptografada
      </div>
    </AuthShell>
  );
};

export default Login;
