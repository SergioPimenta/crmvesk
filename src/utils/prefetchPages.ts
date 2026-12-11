let started = false;

/**
 * Depois que o CRM abre, baixa em segundo plano (quando o navegador está ocioso) as páginas mais usadas,
 * para a troca de página continuar instantânea mesmo com o carregamento por página. Arquivos estáticos
 * da CDN: não custam nada ao servidor nem ao banco.
 */
export function prefetchMainPages() {
  if (started || typeof window === 'undefined') return;
  started = true;
  const run = () => {
    void import('../admin/WhatsApp');
    void import('../admin/Pipeline');
    void import('../admin/Contatos');
    void import('../admin/Agenda');
    void import('../admin/Propostas');
    void import('../admin/Dashboard');
  };
  if ('requestIdleCallback' in window) window.requestIdleCallback(run, { timeout: 5000 });
  else setTimeout(run, 3000);
}
