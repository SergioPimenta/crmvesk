import type { MouseEvent } from 'react';
import CrmCheckbox from '../../components/crm/CrmCheckbox';
import type { Contact } from '../../contexts/CrmDataContext';
import { contactOrigin } from '../../utils/contactOrigin';
import { initials } from '../../utils/initials';
import { PAGE_SIZE } from './types';

type Props = {
  rows: Contact[];
  loading: boolean;
  isAdmin: boolean;
  selectedIds: Set<string>;
  onToggleSelected: (id: string) => void;
  onSelectAll: (ids: string[]) => void;
  ownerName: (ownerId?: number | null) => string | null;
  /** Há busca ou filtro aplicado: muda a mensagem de lista vazia. */
  hasFilters: boolean;
  onClearFilters: () => void;
  onEdit: (id: string) => void;
  /** Sem acesso ao WhatsApp, o atalho da conversa some. */
  onOpenChat?: (id: string) => void;
  /** Sem a permissão de excluir, o botão some. */
  onDelete?: (id: string) => void;
  page: number;
  totalPages: number;
  total: number;
  onPageChange: (page: number) => void;
};

/** "https://www.loja.com.br/" vira "loja.com.br": o que importa na lista é reconhecer o site. */
const siteLabel = (site: string) =>
  site
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/^www\./i, '')
    .replace(/\/+$/, '');

const hasPhone = (phone?: string) => (phone ?? '').replace(/\D/g, '').length >= 10;

/** Tabela de contatos (com seleção e responsável para administradores) e a paginação. */
const ContactsTable = ({
  rows,
  loading,
  isAdmin,
  selectedIds,
  onToggleSelected,
  onSelectAll,
  ownerName,
  hasFilters,
  onClearFilters,
  onEdit,
  onOpenChat,
  onDelete,
  page,
  totalPages,
  total,
  onPageChange,
}: Props) => {
  // Clicar em qualquer ponto livre da linha abre o contato; links, botões e a seleção seguem com a própria ação.
  const openFromRow = (e: MouseEvent, id: string) => {
    if ((e.target as HTMLElement).closest('a, button, input, label, .col-check')) return;
    if (window.getSelection()?.toString()) return;
    onEdit(id);
  };

  return (
    <>
      <div className="contacts-table-wrap">
        <table className="crm-table contacts-table" aria-label="Lista de contatos cadastrados">
          <thead>
            <tr>
              {isAdmin ? (
                <th className="col-check">
                  <CrmCheckbox
                    ariaLabel="Selecionar todos os contatos listados"
                    checked={rows.length > 0 && rows.every((c) => selectedIds.has(c.id))}
                    indeterminate={rows.some((c) => selectedIds.has(c.id))}
                    disabled={rows.length === 0}
                    onChange={(checked) => onSelectAll(checked ? rows.map((c) => c.id) : [])}
                  />
                </th>
              ) : null}
              <th>Contato</th>
              <th>Telefone</th>
              <th>Site</th>
              <th>Etapa</th>
              <th className="cell-origin">Origem</th>
              {isAdmin ? <th className="cell-owner">Responsável</th> : null}
              <th aria-label="Ações" />
            </tr>
          </thead>
          <tbody>
            {rows.map((c) => (
              <tr
                key={c.id}
                className={selectedIds.has(c.id) ? 'selected' : undefined}
                onClick={(e) => openFromRow(e, c.id)}
              >
                {isAdmin ? (
                  <td className="col-check">
                    <CrmCheckbox
                      ariaLabel={`Selecionar ${c.nome}`}
                      checked={selectedIds.has(c.id)}
                      onChange={() => onToggleSelected(c.id)}
                    />
                  </td>
                ) : null}
                <td className="cell-name">
                  <div className="contact-name-cell">
                    <div className={`contact-av${c.precisaFollowUp ? ' attention' : ''}`}>{initials(c.nome)}</div>
                    <div className="contact-name-cell__body">
                      <div className="contact-name-cell__title">
                        <button type="button" className="contacts-open" title={c.nome} onClick={() => onEdit(c.id)}>
                          {c.nome}
                        </button>
                        {c.precisaFollowUp ? <span className="pill-attention">Novo</span> : null}
                      </div>
                      {c.email ? <div className="contact-name-cell__email">{c.email}</div> : null}
                    </div>
                  </div>
                </td>
                <td className="cell-phone">{c.telefone || <span className="cell-empty">Sem telefone</span>}</td>
                <td className="cell-site">
                  {c.site?.trim() ? (
                    <a
                      href={c.site.startsWith('http') ? c.site : `https://${c.site}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="scrape-site-link"
                      title={c.site}
                    >
                      {siteLabel(c.site)}
                    </a>
                  ) : (
                    <span className="cell-empty">Sem site</span>
                  )}
                </td>
                <td className="cell-stage">
                  <span className="pill-stage">{c.etapa}</span>
                </td>
                <td className="cell-origin">{contactOrigin(c.ultimaInteracao)}</td>
                {isAdmin ? (
                  <td className="cell-owner">{ownerName(c.ownerId) ?? <span className="cell-empty">Sem responsável</span>}</td>
                ) : null}
                <td className="cell-actions">
                  <div className="contacts-actions">
                    {onOpenChat && hasPhone(c.telefone) ? (
                      <button
                        type="button"
                        className="contacts-icon-btn chat"
                        onClick={() => onOpenChat(c.id)}
                        aria-label={`Abrir conversa com ${c.nome}`}
                        title="Abrir conversa no WhatsApp"
                      >
                        <i className="ti ti-brand-whatsapp" aria-hidden="true" />
                      </button>
                    ) : null}
                    <button
                      type="button"
                      className="contacts-icon-btn"
                      onClick={() => onEdit(c.id)}
                      aria-label={`Editar ${c.nome}`}
                      title="Editar"
                    >
                      <i className="ti ti-pencil" aria-hidden="true" />
                    </button>
                    {onDelete ? (
                      <button
                        type="button"
                        className="contacts-icon-btn danger"
                        onClick={() => onDelete(c.id)}
                        aria-label={`Excluir ${c.nome}`}
                        title="Excluir"
                      >
                        <i className="ti ti-trash" aria-hidden="true" />
                      </button>
                    ) : null}
                  </div>
                </td>
              </tr>
            ))}
            {rows.length === 0 ? (
              <tr className="row-empty">
                <td colSpan={isAdmin ? 8 : 6}>
                  {loading ? (
                    'Carregando…'
                  ) : hasFilters ? (
                    <>
                      Nenhum contato com esses filtros.{' '}
                      <button type="button" className="crm-card-action" onClick={onClearFilters}>
                        Limpar filtros
                      </button>
                    </>
                  ) : (
                    'Nenhum contato nesta aba.'
                  )}
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>

      <div className="contacts-pagination" aria-label="Paginação de contatos">
        <span className="contacts-assign-count">
          {total === 0 ? '0 contatos' : `${(page - 1) * PAGE_SIZE + 1}–${Math.min(page * PAGE_SIZE, total)} de ${total}`}
        </span>
        <button
          type="button"
          className="crm-action-btn"
          disabled={page <= 1 || loading}
          onClick={() => onPageChange(Math.max(1, page - 1))}
        >
          Anterior
        </button>
        <span className="contacts-assign-count">
          Página {page} de {totalPages}
        </span>
        <button
          type="button"
          className="crm-action-btn"
          disabled={page >= totalPages || loading}
          onClick={() => onPageChange(Math.min(totalPages, page + 1))}
        >
          Próxima
        </button>
      </div>
    </>
  );
};

export default ContactsTable;
