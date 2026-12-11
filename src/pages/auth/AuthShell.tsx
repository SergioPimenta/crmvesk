import { useEffect, type ReactNode } from 'react';

type Props = {
  headline: ReactNode;
  tagline: ReactNode;
  /** Conteúdo extra do painel lateral (lista de recursos, passos…). */
  aside?: ReactNode;
  title: ReactNode;
  subtitle?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
};

/** Moldura das telas de acesso (entrar, criar conta, convite, senha): painel da marca + cartão do formulário. */
const AuthShell = ({ headline, tagline, aside, title, subtitle, children, footer }: Props) => {
  useEffect(() => {
    document.body.classList.add('vesk-app');
    return () => document.body.classList.remove('vesk-app');
  }, []);

  return (
    <div className="vesk-login-page">
      <div className="vesk-login-shell">
        <aside className="vesk-login-marketing">
          <div className="vesk-login-marketing-glow" aria-hidden="true" />
          <div className="vesk-login-marketing-grid" aria-hidden="true" />
          <div className="vesk-login-marketing-inner">
            <div className="vesk-login-brand">
              <img src="/logo-mark.svg" className="vesk-login-brand-logo" alt="" aria-hidden="true" />
              <span>
                VESK <b>CRM</b>
              </span>
            </div>
            <h1 className="vesk-login-headline">{headline}</h1>
            <p className="vesk-login-tagline">{tagline}</p>
            {aside}
          </div>
        </aside>

        <main className="vesk-login-formside">
          <div className="vesk-login-card">
            <div className="vesk-login-header">
              <img src="/logo-mark.svg" className="vesk-login-logo-img" alt="" aria-hidden="true" />
              <h2 className="vesk-login-welcome">{title}</h2>
              {subtitle ? <p className="vesk-login-sub">{subtitle}</p> : null}
            </div>
            {children}
            {footer ? <div className="vesk-auth-footer">{footer}</div> : null}
          </div>
        </main>
      </div>
    </div>
  );
};

export default AuthShell;
