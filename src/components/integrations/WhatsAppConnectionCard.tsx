import { Link } from 'react-router-dom';

type Props = {
  phone: string;
  method: 'manual' | 'embedded';
  coexistence: boolean;
  onTemplates: () => void;
  onDisconnect: () => void;
};

/** `5541987249594` → `+55 41 98724-9594`. Fora do padrão brasileiro, mostra os dígitos como vieram. */
function formatPhone(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  const br = digits.match(/^55(\d{2})(\d{4,5})(\d{4})$/);
  if (br) return `+55 ${br[1]} ${br[2]}-${br[3]}`;
  return digits ? `+${digits}` : '';
}

const WhatsAppConnectionCard = ({ phone, method, coexistence, onTemplates, onDisconnect }: Props) => {
  const formatted = formatPhone(phone);

  return (
    <section className="wa-int-card" aria-label="Conexão do WhatsApp">
      <div className="wa-int-card-top">
        <div>
          <span className="wa-int-label">Número conectado</span>
          <strong className="wa-int-phone">{formatted || 'Não informado'}</strong>
        </div>
        <div className="wa-int-actions">
          <Link to="/admin/whatsapp" className="crm-btn-primary">
            <i className="ti ti-messages" aria-hidden="true" />
            Abrir conversas
          </Link>
          <button type="button" className="crm-btn-secondary" onClick={onTemplates}>
            <i className="ti ti-template" aria-hidden="true" />
            Modelos de mensagem
          </button>
        </div>
      </div>

      <dl className="wa-int-details">
        <div>
          <dt>Provedor</dt>
          <dd>API oficial da Meta</dd>
        </div>
        <div>
          <dt>Configuração</dt>
          <dd>{method === 'embedded' ? 'Conexão rápida' : 'Manual'}</dd>
        </div>
        {method === 'embedded' ? (
          <div>
            <dt>App no celular</dt>
            <dd>{coexistence ? 'Continua funcionando' : 'Número usado só pelo CRM'}</dd>
          </div>
        ) : null}
      </dl>

      <div className="wa-int-card-foot">
        <span>Ao desconectar, suas conversas são mantidas.</span>
        <button type="button" className="crm-btn-secondary crm-btn-danger" onClick={onDisconnect}>
          <i className="ti ti-plug-connected-x" aria-hidden="true" />
          Desconectar
        </button>
      </div>
    </section>
  );
};

export default WhatsAppConnectionCard;
