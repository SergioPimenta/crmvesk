import { ORIGIN_OPTIONS, type ContactFilters } from './types';

type Props = {
  query: string;
  onQueryChange: (value: string) => void;
  filters: ContactFilters;
  onFiltersChange: (next: ContactFilters) => void;
  /** Etapas presentes nos contatos. */
  etapas: string[];
  hasFilters: boolean;
  onClear: () => void;
};

/** Busca, filtros e ordem da lista de contatos. */
const ContactsToolbar = ({ query, onQueryChange, filters, onFiltersChange, etapas, hasFilters, onClear }: Props) => (
  <div className="contacts-toolbar">
    <div className="crm-inline-search contacts-toolbar__search" role="search">
      <i className="ti ti-search si" aria-hidden="true" />
      <input
        value={query}
        onChange={(e) => onQueryChange(e.target.value)}
        placeholder="Buscar por nome, telefone, e-mail ou site…"
        aria-label="Buscar contatos"
      />
    </div>
    <select
      value={filters.etapa}
      onChange={(e) => onFiltersChange({ ...filters, etapa: e.target.value })}
      aria-label="Filtrar por etapa"
    >
      <option value="">Todas as etapas</option>
      {etapas.map((etapa) => (
        <option key={etapa} value={etapa}>
          {etapa}
        </option>
      ))}
    </select>
    <select
      value={filters.origem}
      onChange={(e) => onFiltersChange({ ...filters, origem: e.target.value })}
      aria-label="Filtrar por origem"
    >
      <option value="">Todas as origens</option>
      {ORIGIN_OPTIONS.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
    {hasFilters ? (
      <button type="button" className="crm-action-btn" onClick={onClear}>
        <i className="ti ti-x" aria-hidden="true" />
        Limpar filtros
      </button>
    ) : null}
    <select
      className="contacts-toolbar__order"
      value={filters.ordem}
      onChange={(e) => onFiltersChange({ ...filters, ordem: e.target.value as ContactFilters['ordem'] })}
      aria-label="Ordenar contatos"
    >
      <option value="recentes">Mais recentes primeiro</option>
      <option value="antigos">Mais antigos primeiro</option>
      <option value="nome">Nome de A a Z</option>
    </select>
  </div>
);

export default ContactsToolbar;
