import { useEffect, useState } from 'react';

type Props = { text: string; label?: string; compact?: boolean };

/** Copia para a área de transferência e confirma por 2 s ("Copiado"). */
const CopyButton = ({ text, label = 'Copiar', compact = false }: Props) => {
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) return undefined;
    const t = window.setTimeout(() => setCopied(false), 2000);
    return () => window.clearTimeout(t);
  }, [copied]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      // Navegadores sem permissão de área de transferência: seleção manual.
      const el = document.createElement('textarea');
      el.value = text;
      document.body.appendChild(el);
      el.select();
      document.execCommand('copy');
      el.remove();
    }
    setCopied(true);
  };

  return (
    <button
      type="button"
      className={compact ? 'crm-action-btn' : 'crm-btn-secondary'}
      onClick={() => void copy()}
      aria-live="polite"
      title={compact ? label : undefined}
    >
      <i className={`ti ${copied ? 'ti-check' : 'ti-copy'}`} aria-hidden="true" />
      {copied ? 'Copiado' : label}
    </button>
  );
};

export default CopyButton;
