import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../../services/api';
import type { EmbeddedSignupConfig } from './useEmbeddedSignup';

type SignupSession = { wabaId: string; phoneNumberId: string; event: string };
type ConnectResult = { phone: string; warnings: string[]; pin?: string };

type FacebookSdk = {
  init(options: Record<string, unknown>): void;
  login(callback: (response: { authResponse?: { code?: string } | null }) => void, options: Record<string, unknown>): void;
};

declare global {
  interface Window {
    FB?: FacebookSdk;
    fbAsyncInit?: () => void;
  }
}

const SDK_ID = 'facebook-jssdk';

const fromMeta = (origin: string) => {
  try {
    const host = new URL(origin).hostname;
    return host === 'facebook.com' || host.endsWith('.facebook.com');
  } catch {
    return false;
  }
};

type Props = {
  config: Extract<EmbeddedSignupConfig, { available: true }>;
  /** Chamado quando terminou e não há mais nada para a pessoa ler. */
  onConnected: () => void;
};

/** Conexão em um clique: abre a janela da Meta, onde a pessoa informa o número e confirma no celular. */
const WhatsAppOneClick = ({ config, onConnected }: Props) => {
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<ConnectResult | null>(null);
  const session = useRef<SignupSession | null>(null);
  const sessionError = useRef('');
  const onSession = useRef<(() => void) | null>(null);

  // O script precisa estar carregado antes do clique: a janela só abre se FB.login rodar no próprio clique.
  useEffect(() => {
    const init = () => {
      window.FB?.init({ appId: config.appId, autoLogAppEvents: true, xfbml: false, version: config.graphVersion });
      setReady(true);
    };
    if (window.FB) {
      init();
      return;
    }
    window.fbAsyncInit = init;
    if (document.getElementById(SDK_ID)) return;
    const script = document.createElement('script');
    script.id = SDK_ID;
    script.src = 'https://connect.facebook.net/pt_BR/sdk.js';
    script.async = true;
    script.crossOrigin = 'anonymous';
    script.onerror = () => {
      script.remove();
      setError('Não foi possível carregar a janela da Meta. Desative o bloqueador de anúncios e recarregue a página.');
    };
    document.body.appendChild(script);
  }, [config.appId, config.graphVersion]);

  // A Meta informa a conta e o número escolhidos por mensagem da janela, separado do código de autorização.
  useEffect(() => {
    const listen = (message: MessageEvent) => {
      if (!fromMeta(message.origin)) return;
      let payload: { type?: string; event?: string; data?: Record<string, string> };
      try {
        payload = typeof message.data === 'string' ? JSON.parse(message.data) : message.data;
      } catch {
        return;
      }
      if (payload?.type !== 'WA_EMBEDDED_SIGNUP') return;

      if (payload.event?.startsWith('FINISH')) {
        session.current = {
          wabaId: String(payload.data?.waba_id || ''),
          phoneNumberId: String(payload.data?.phone_number_id || ''),
          event: payload.event,
        };
        onSession.current?.();
      } else if (payload.event === 'ERROR') {
        sessionError.current = payload.data?.error_message || '';
      }
    };
    window.addEventListener('message', listen);
    return () => window.removeEventListener('message', listen);
  }, []);

  const waitForSession = () =>
    new Promise<SignupSession | null>((resolve) => {
      if (session.current) return resolve(session.current);
      const timer = window.setTimeout(() => resolve(null), 10_000);
      onSession.current = () => {
        window.clearTimeout(timer);
        resolve(session.current);
      };
    });

  const finish = useCallback(
    async (code: string) => {
      const chosen = await waitForSession();
      if (!chosen) {
        setError('A Meta não informou qual conta foi conectada. Tente de novo e vá até o botão “Concluir”.');
        setBusy(false);
        return;
      }
      try {
        const data = await api.post<ConnectResult>('/whatsapp/embedded/connect', { code, ...chosen });
        if (data.pin || data.warnings.length) setResult(data);
        else onConnected();
      } catch (err: unknown) {
        setError(err instanceof Error ? err.message : 'Erro ao conectar o WhatsApp');
      } finally {
        setBusy(false);
      }
    },
    [onConnected]
  );

  const start = () => {
    if (!window.FB) return;
    session.current = null;
    sessionError.current = '';
    setError('');
    setBusy(true);
    // O SDK da Meta não aceita função async aqui.
    window.FB.login(
      (response) => {
        const code = response?.authResponse?.code;
        if (code) {
          void finish(code);
          return;
        }
        setBusy(false);
        setError(sessionError.current || 'A conexão não foi concluída. Clique de novo quando quiser continuar.');
      },
      {
        config_id: config.configId,
        response_type: 'code',
        override_default_response_type: true,
        // Permite manter o número no app WhatsApp Business do celular.
        extras: { setup: {}, featureType: 'whatsapp_business_app_onboarding', sessionInfoVersion: '3' },
      }
    );
  };

  if (result) {
    return (
      <div className="wa-oneclick">
        <h4>WhatsApp conectado</h4>
        {result.pin ? (
          <p>
            Guarde o PIN de duas etapas do número: <strong>{result.pin}</strong>. Ele não aparece de novo.
          </p>
        ) : null}
        {result.warnings.map((warning) => (
          <p key={warning}>{warning}</p>
        ))}
        <button type="button" className="crm-btn-primary" onClick={onConnected}>
          Continuar
        </button>
      </div>
    );
  }

  return (
    <div className="wa-oneclick wa-connect">
      <div className="wa-connect-grid">
        <div className="wa-connect-main">
          <h4>Conecte em poucos cliques</h4>
          <p>Atenda pelo CRM com a API oficial da Meta.</p>
          <ol className="wa-connect-steps">
            <li>
              <strong>Entre com o Facebook</strong>
              <span>Use a conta que administra a sua empresa.</span>
            </li>
            <li>
              <strong>Informe o número</strong>
              <span>A janela da Meta guia o cadastro.</span>
            </li>
            <li>
              <strong>Confirme que o número é seu</strong>
              <span>No WhatsApp Business do celular ou pelo código que a Meta enviar.</span>
            </li>
          </ol>
          {error ? (
            <p className="wa-oneclick-error" role="alert">
              {error}
            </p>
          ) : null}
          <button type="button" className="crm-btn-primary" onClick={start} disabled={!ready || busy}>
            <i className="ti ti-brand-whatsapp" aria-hidden="true" />
            {busy ? 'Conectando…' : 'Conectar WhatsApp'}
          </button>
          <p className="wa-oneclick-note">
            A Meta cobra as mensagens enviadas pelo CRM direto de você: cadastre um cartão na sua conta do WhatsApp
            quando ela pedir. As mensagens enviadas pelo celular continuam grátis.
          </p>
        </div>

        <div className="wa-connect-changes">
          <strong>Se o número já usa o WhatsApp Business</strong>
          <p>O aplicativo continua funcionando no aparelho, mas isto muda nele:</p>
          <ul>
            <li>
              <i className="ti ti-speakerphone" aria-hidden="true" />
              Listas de transmissão ficam só para leitura, e não dá para criar novas.
            </li>
            <li>
              <i className="ti ti-clock" aria-hidden="true" />
              Nas conversas individuais, deixam de funcionar as mensagens temporárias, a visualização única e a
              localização em tempo real.
            </li>
            <li>
              <i className="ti ti-device-desktop" aria-hidden="true" />
              WhatsApp Web e computador são desconectados. Dá para conectar de novo, menos o programa para Windows.
            </li>
            <li>
              <i className="ti ti-users" aria-hidden="true" />
              Os grupos continuam no celular e não aparecem no CRM.
            </li>
          </ul>
          <p className="wa-connect-backup">
            <strong>Faça um backup das conversas antes.</strong> Para desfazer, no celular: Configurações → Conta →
            Plataforma comercial → Desconectar.
          </p>
        </div>
      </div>
    </div>
  );
};

export default WhatsAppOneClick;
