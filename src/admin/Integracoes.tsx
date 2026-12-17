import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, Navigate, useSearchParams } from 'react-router-dom';
import CrmLayout from '../components/crm/CrmLayout';
import ContactFormTab from '../components/integrations/ContactFormTab';
import WhatsAppButtonTab from '../components/integrations/WhatsAppButtonTab';
import WhatsAppConnectionCard from '../components/integrations/WhatsAppConnectionCard';
import WhatsAppOneClick from '../components/integrations/WhatsAppOneClick';
import { useEmbeddedSignupConfig } from '../components/integrations/useEmbeddedSignup';
import MessageTemplatesModal from '../components/integrations/MessageTemplatesModal';
import { useAuth } from '../contexts/AuthContext';
import { api } from '../services/api';

type IntegrationTab = 'whatsapp' | 'formulario' | 'botao';

type WaSettings = {
  phoneNumberId?: string;
  phone: string;
  status: string;
  hasApiKey: boolean;
  hasAppSecret?: boolean;
  wabaId?: string;
  metaAppId?: string;
  hasWabaId?: boolean;
  apiKeyPreview: string;
  webhookUrl?: string;
  verifyToken?: string;
  connectionMethod?: 'manual' | 'embedded';
  coexistence?: boolean;
};

const TABS: { id: IntegrationTab; label: string; icon: string }[] = [
  { id: 'whatsapp', label: 'WhatsApp', icon: 'ti-brand-whatsapp' },
  { id: 'formulario', label: 'Formulário de contato', icon: 'ti-forms' },
  { id: 'botao', label: 'Botão WhatsApp', icon: 'ti-click' },
];

const Integracoes = () => {
  const { can } = useAuth();
  // A página é a configuração do canal do WhatsApp ("Configurar o WhatsApp" no perfil de acesso).
  const allowed = can('whatsapp.manage');
  const [searchParams, setSearchParams] = useSearchParams();
  const tabParam = searchParams.get('tab') as IntegrationTab | null;
  const activeTab: IntegrationTab = TABS.some((t) => t.id === tabParam) ? tabParam! : 'whatsapp';

  const [configured, setConfigured] = useState(false);
  const [hasStoredApiKey, setHasStoredApiKey] = useState(false);
  const [hasStoredAppSecret, setHasStoredAppSecret] = useState(false);
  const [status, setStatus] = useState<'disconnected' | 'connecting' | 'connected'>('disconnected');
  const [webhookUrl, setWebhookUrl] = useState('');
  const [verifyToken, setVerifyToken] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState('');
  const [copiedField, setCopiedField] = useState<'webhook' | 'token' | null>(null);
  const [templatesOpen, setTemplatesOpen] = useState(false);
  const [connectionMethod, setConnectionMethod] = useState<'manual' | 'embedded'>('manual');
  const [coexistence, setCoexistence] = useState(false);
  const [manualOpen, setManualOpen] = useState(false);
  const signup = useEmbeddedSignupConfig(allowed);

  const [phoneNumberId, setPhoneNumberId] = useState('');
  const [apiToken, setApiToken] = useState('');
  const [appSecret, setAppSecret] = useState('');
  const [metaAppId, setMetaAppId] = useState('');
  const [wabaId, setWabaId] = useState('');
  const [phone, setPhone] = useState('');

  const setTab = (tab: IntegrationTab) => {
    setSearchParams({ tab }, { replace: true });
  };

  const loadConfig = useCallback(async () => {
    const data = await api.get<{ configured: boolean; settings: WaSettings | null }>('/whatsapp/config');
    setConfigured(data.configured);
    if (data.settings) {
      setHasStoredApiKey(Boolean(data.settings.hasApiKey));
      setHasStoredAppSecret(Boolean(data.settings.hasAppSecret));
      setPhoneNumberId(data.settings.phoneNumberId || '');
      setPhone(data.settings.phone || '');
      setMetaAppId(data.settings.metaAppId || '');
      setWabaId(data.settings.wabaId || '');
      setWebhookUrl(data.settings.webhookUrl || '');
      setVerifyToken(data.settings.verifyToken || '');
      setStatus((data.settings.status as typeof status) || 'disconnected');
      setConnectionMethod(data.settings.connectionMethod || 'manual');
      setCoexistence(Boolean(data.settings.coexistence));
    }
  }, []);

  const loadStatus = useCallback(async () => {
    try {
      const data = await api.get<{
        configured: boolean;
        status: typeof status;
        webhookUrl?: string;
        error?: string;
      }>('/whatsapp/status');
      setConfigured(data.configured);
      setStatus(data.status || 'disconnected');
      if (data.webhookUrl) setWebhookUrl(data.webhookUrl);
      if (data.error) setError(data.error);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Erro ao consultar status');
    }
  }, []);

  useEffect(() => {
    if (!allowed) return;
    void (async () => {
      setLoading(true);
      try {
        await loadConfig();
        await loadStatus();
      } finally {
        setLoading(false);
      }
    })();
  }, [loadConfig, loadStatus]);

  const statusLabel = useMemo(() => {
    if (status === 'connected') return 'Conectado';
    if (status === 'connecting') return 'Conectando…';
    return 'Desconectado';
  }, [status]);

  const copyText = async (text: string, field: 'webhook' | 'token') => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedField(field);
      window.setTimeout(() => setCopiedField(null), 2000);
    } catch {
      /* ignore */
    }
  };

  const validateMetaRequired = () => {
    if (!phoneNumberId.trim()) {
      setError('Phone Number ID é obrigatório');
      return false;
    }
    if (!apiToken.trim() && !(configured && hasStoredApiKey)) {
      setError('Access Token é obrigatório');
      return false;
    }
    if (!appSecret.trim() && !(configured && hasStoredAppSecret)) {
      setError('App Secret é obrigatório');
      return false;
    }
    if (!metaAppId.trim()) {
      setError('App ID (Meta) é obrigatório');
      return false;
    }
    return true;
  };

  const saveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!validateMetaRequired()) return;
    setSaving(true);
    setError('');
    try {
      await api.put('/whatsapp/config', {
        provider: 'meta',
        phoneNumberId: phoneNumberId.trim(),
        accessToken: apiToken.trim() || undefined,
        appSecret: appSecret.trim() || undefined,
        metaAppId: metaAppId.trim(),
        wabaId: wabaId.trim() || undefined,
        phone: phone.trim(),
      });
      setApiToken('');
      setAppSecret('');
      await loadConfig();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Erro ao salvar configuração');
    } finally {
      setSaving(false);
    }
  };

  const handleConnect = async () => {
    if (!validateMetaRequired()) return;
    setConnecting(true);
    setError('');
    try {
      await api.put('/whatsapp/config', {
        provider: 'meta',
        phoneNumberId: phoneNumberId.trim(),
        accessToken: apiToken.trim() || undefined,
        appSecret: appSecret.trim() || undefined,
        metaAppId: metaAppId.trim(),
        wabaId: wabaId.trim() || undefined,
        phone: phone.trim(),
      });
      setConfigured(true);
      setHasStoredApiKey(true);
      setHasStoredAppSecret(true);
      setApiToken('');
      setAppSecret('');
      const data = await api.post<{ status: string; webhookUrl?: string }>('/whatsapp/connect', {});
      setStatus((data.status as typeof status) || 'connecting');
      if (data.webhookUrl) setWebhookUrl(data.webhookUrl);
      await loadConfig();
      await loadStatus();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Erro ao conectar');
    } finally {
      setConnecting(false);
    }
  };

  const handleDisconnect = async () => {
    const phoneHint = coexistence
      ? '\n\nNo celular, desconecte também em Configurações > Conta > Plataforma comercial.'
      : '';
    if (!window.confirm(`Desconectar WhatsApp? A configuração será removida, mas suas conversas serão mantidas.${phoneHint}`)) return;
    try {
      await api.delete('/whatsapp/config');
      setConfigured(false);
      setHasStoredApiKey(false);
      setHasStoredAppSecret(false);
      setStatus('disconnected');
      setApiToken('');
      setAppSecret('');
      setWebhookUrl('');
      setVerifyToken('');
      setConnectionMethod('manual');
      setCoexistence(false);
      setPhoneNumberId('');
      setMetaAppId('');
      setWabaId('');
      setPhone('');
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Erro ao desconectar');
    }
  };

  const isLocked = status === 'connected';

  // Quem configurou manualmente continua vendo a mesma tela; o botão é para conexão nova ou feita por ele.
  const embedded = configured && connectionMethod === 'embedded';
  const oneClick = signup?.available && (!configured || (embedded && status !== 'connected')) ? signup : null;
  const showManual = !loading && signup !== null && !embedded && (!oneClick || manualOpen);

  const reloadAfterSignup = useCallback(() => {
    setError('');
    void loadConfig().then(loadStatus);
  }, [loadConfig, loadStatus]);

  if (!allowed) {
    return <Navigate to="/admin" replace />;
  }

  return (
    <CrmLayout>
      <div className="crm-page-header">
        <div>
          <h1 className="crm-page-title">Integrações</h1>
          <div className="crm-page-sub">
            Conecte canais externos ao CRM ·{' '}
            <Link to="/admin/whatsapp" style={{ color: 'var(--vesk-accent)' }}>
              Abrir chat WhatsApp
            </Link>
          </div>
        </div>
      </div>

      <div className="crm-card integration-card">
        <div className="crm-tabs" aria-label="Integrações disponíveis">
          {TABS.map((tab) => (
            <button
              key={tab.id}
              type="button"
              className={`crm-tab${activeTab === tab.id ? ' active' : ''}`}
              onClick={() => setTab(tab.id)}
            >
              <i className={`ti ${tab.icon}`} aria-hidden="true" />
              {tab.label}
            </button>
          ))}
        </div>

        {activeTab === 'whatsapp' ? (
          <div className="integration-panel">
            <div className="integration-panel-head">
              <div className="integration-brand whatsapp">
                <i className="ti ti-brand-whatsapp" aria-hidden="true" />
              </div>
              <div>
                <h3 className="integration-panel-title">WhatsApp Business</h3>
                <p className="integration-panel-desc">
                  Atenda seus clientes pelo CRM usando a API oficial da Meta.
                </p>
              </div>
              <span className={`pill-status ${status === 'connected' ? 'ok' : status === 'connecting' ? 'wait' : 'warn'}`}>
                {statusLabel}
              </span>
            </div>

            <div className={`wa-int-layout${oneClick && !isLocked ? ' solo' : ''}`}>
              <div className="wa-int-main">
            {error ? (
              <div className="integration-hint" style={{ marginBottom: 12, borderColor: '#e0525240', color: '#e05252' }}>
                <i className="ti ti-alert-circle" aria-hidden="true" />
                <span>{error}</span>
              </div>
            ) : null}

            {loading ? <div className="kanban-empty">Carregando…</div> : null}

            {!loading && oneClick ? <WhatsAppOneClick config={oneClick} onConnected={reloadAfterSignup} /> : null}

            {!loading && isLocked ? (
              <WhatsAppConnectionCard
                phone={phone}
                method={connectionMethod}
                coexistence={coexistence}
                onTemplates={() => setTemplatesOpen(true)}
                onDisconnect={() => void handleDisconnect()}
              />
            ) : null}

            {!loading && embedded && !isLocked ? (
              <div className="wa-int-reset">
                <button type="button" className="crm-btn-secondary crm-btn-danger" onClick={() => void handleDisconnect()}>
                  Desconectar
                </button>
              </div>
            ) : null}

            {!loading && oneClick && !embedded ? (
              <button
                type="button"
                className="wa-manual-switch"
                aria-expanded={manualOpen}
                onClick={() => setManualOpen((open) => !open)}
              >
                <i className="ti ti-settings" aria-hidden="true" />
                <span>
                  <strong>Configuração manual</strong>
                  <small>Para quem já tem um app próprio na Meta</small>
                </span>
                <i className={`ti ${manualOpen ? 'ti-chevron-up' : 'ti-chevron-down'}`} aria-hidden="true" />
              </button>
            ) : null}

            {showManual ? (
            <details className="wa-int-setup" open={!isLocked || undefined} key={isLocked ? 'locked' : 'editing'}>
              <summary className={isLocked ? '' : 'wa-int-setup-hidden'}>Dados da configuração e webhook</summary>
            <form className="wa-manual" onSubmit={saveConfig} autoComplete="off">
              <fieldset className="wa-manual-group">
                <legend>Aplicativo na Meta</legend>
                <div className="wa-manual-grid">
                  <div className="crm-field">
                    <label htmlFor="wa_app_id">App ID (Meta)</label>
                    <input
                      id="wa_app_id"
                      aria-describedby="wa_app_id_hint"
                      name="meta_app_id"
                      value={metaAppId}
                      onChange={(e) => setMetaAppId(e.target.value)}
                      placeholder="Ex: 1234567890123456"
                      disabled={isLocked}
                      required
                      autoComplete="off"
                      autoCorrect="off"
                      autoCapitalize="off"
                      spellCheck={false}
                      data-lpignore="true"
                      data-1p-ignore
                    />
                    <small id="wa_app_id_hint">Em Configurações do app → Básico.</small>
                  </div>
                  <div className="crm-field">
                    <label htmlFor="wa_app_secret">App Secret</label>
                    <input
                      id="wa_app_secret"
                      aria-describedby="wa_app_secret_hint"
                      name="meta_app_secret"
                      type="password"
                      value={appSecret}
                      onChange={(e) => setAppSecret(e.target.value)}
                      placeholder={configured ? 'Deixe em branco para manter o atual' : 'Segredo do app Meta'}
                      disabled={isLocked}
                      required={!configured || !hasStoredAppSecret}
                      autoComplete="new-password"
                      data-lpignore="true"
                      data-1p-ignore
                    />
                    <small id="wa_app_secret_hint">Na mesma página, em “Chave secreta”.</small>
                  </div>
                </div>
              </fieldset>

              <fieldset className="wa-manual-group">
                <legend>Número do WhatsApp</legend>
                <div className="wa-manual-grid">
                  <div className="crm-field">
                    <label htmlFor="wa_phone_id">Phone Number ID</label>
                    <input
                      id="wa_phone_id"
                      aria-describedby="wa_phone_id_hint"
                      name="meta_phone_number_id"
                      value={phoneNumberId}
                      onChange={(e) => setPhoneNumberId(e.target.value)}
                      placeholder="Ex: 123456789012345"
                      disabled={isLocked}
                      required
                      autoComplete="off"
                      autoCorrect="off"
                      autoCapitalize="off"
                      spellCheck={false}
                      data-lpignore="true"
                      data-1p-ignore
                    />
                    <small id="wa_phone_id_hint">Em WhatsApp → Configuração da API.</small>
                  </div>
                  <div className="crm-field">
                    <label htmlFor="wa_waba_id">WABA ID (conta do WhatsApp Business)</label>
                    <input
                      id="wa_waba_id"
                      aria-describedby="wa_waba_id_hint"
                      name="meta_waba_id"
                      value={wabaId}
                      onChange={(e) => setWabaId(e.target.value)}
                      placeholder="Ex: 102289599326934"
                      disabled={isLocked}
                      autoComplete="off"
                      autoCorrect="off"
                      autoCapitalize="off"
                      spellCheck={false}
                      data-lpignore="true"
                      data-1p-ignore
                    />
                    <small id="wa_waba_id_hint">Aparece junto do Phone Number ID.</small>
                  </div>
                  <div className="crm-field">
                    <label htmlFor="wa_phone">Número exibido (opcional)</label>
                    <input
                      id="wa_phone"
                      name="meta_display_phone"
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      placeholder="Ex: 5511999998888"
                      disabled={isLocked}
                      inputMode="tel"
                      autoComplete="off"
                      autoCorrect="off"
                      autoCapitalize="off"
                      spellCheck={false}
                      data-lpignore="true"
                      data-1p-ignore
                    />
                  </div>
                </div>
              </fieldset>

              <fieldset className="wa-manual-group">
                <legend>Acesso</legend>
                <div className="wa-manual-grid">
                  <div className="crm-field wa-manual-wide">
                    <label htmlFor="wa_token">Access Token (permanente)</label>
                    <input
                      id="wa_token"
                      aria-describedby="wa_token_hint"
                      name="meta_access_token"
                      type="password"
                      value={apiToken}
                      onChange={(e) => setApiToken(e.target.value)}
                      placeholder={configured ? 'Deixe em branco para manter o atual' : 'Token da Meta Graph API'}
                      disabled={isLocked}
                      required={!configured}
                      autoComplete="new-password"
                      data-lpignore="true"
                      data-1p-ignore
                    />
                    <small id="wa_token_hint">Token de um usuário do sistema, sem data para expirar.</small>
                  </div>
                </div>
              </fieldset>

              {webhookUrl ? (
                <div className="integration-hint">
                  <i className="ti ti-webhook" aria-hidden="true" />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <strong>Webhook (configure no Meta for Developers)</strong>
                    <div className="wa-widget-field" style={{ marginTop: 10 }}>
                      <label>URL</label>
                      <div className="wa-widget-copy-row">
                        <code>{webhookUrl}</code>
                        <button
                          type="button"
                          className="crm-btn-secondary wa-widget-btn"
                          onClick={() => void copyText(webhookUrl, 'webhook')}
                        >
                          <i className="ti ti-copy" aria-hidden="true" />
                          {copiedField === 'webhook' ? 'Copiado!' : 'Copiar'}
                        </button>
                      </div>
                    </div>
                    {verifyToken ? (
                      <div className="wa-widget-field" style={{ marginTop: 10 }}>
                        <label>Verify Token</label>
                        <div className="wa-widget-copy-row">
                          <code>{verifyToken}</code>
                          <button
                            type="button"
                            className="crm-btn-secondary wa-widget-btn"
                            onClick={() => void copyText(verifyToken, 'token')}
                          >
                            <i className="ti ti-copy" aria-hidden="true" />
                            {copiedField === 'token' ? 'Copiado!' : 'Copiar'}
                          </button>
                        </div>
                      </div>
                    ) : null}
                  </div>
                </div>
              ) : null}

              {!isLocked ? (
                <div className="crm-form-actions">
                  <button type="submit" className="crm-btn-secondary" disabled={saving}>
                    Salvar configuração
                  </button>
                  <button
                    type="button"
                    className="crm-btn-primary integration-connect-btn"
                    style={{ marginLeft: 'auto' }}
                    onClick={() => void handleConnect()}
                    disabled={connecting}
                  >
                    <i className="ti ti-plug-connected" aria-hidden="true" />
                    {connecting ? 'Conectando…' : 'Validar e conectar'}
                  </button>
                </div>
              ) : null}
            </form>
            </details>
            ) : null}
              </div>

              <aside className="wa-int-aside" aria-labelledby="wa-int-aside-title">
                <h4 id="wa-int-aside-title">O que este canal faz</h4>
                <ul>
                  <li>
                    <i className="ti ti-message-circle" aria-hidden="true" />
                    <div>
                      <strong>Mensagens no CRM</strong>
                      <span>Envie, receba e consulte o histórico na tela Conversas.</span>
                    </div>
                  </li>
                  <li>
                    <i className="ti ti-user-plus" aria-hidden="true" />
                    <div>
                      <strong>Ligado aos contatos</strong>
                      <span>A conversa é associada ao contato pelo número de telefone.</span>
                    </div>
                  </li>
                  <li>
                    <i className="ti ti-bolt" aria-hidden="true" />
                    <div>
                      <strong>Em tempo real</strong>
                      <span>Mensagens recebidas aparecem no chat assim que chegam.</span>
                    </div>
                  </li>
                </ul>
              </aside>
            </div>
          </div>
        ) : activeTab === 'formulario' ? (
          <ContactFormTab />
        ) : activeTab === 'botao' ? (
          <WhatsAppButtonTab />
        ) : null}
      </div>

      <MessageTemplatesModal open={templatesOpen} onClose={() => setTemplatesOpen(false)} />
    </CrmLayout>
  );
};

export default Integracoes;
