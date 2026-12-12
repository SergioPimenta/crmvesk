import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import CopyButton from '../equipe/CopyButton';
import { isMobileLead, leadPhone, toCsv, type LeadRow } from './types';

type SortKey = 'found' | 'rating' | 'reviews' | 'name';
type Option = { id: string; label: string };

type Props = {
  rows: LeadRow[];
  searching: boolean;
  saving: boolean;
  canChat: boolean;
  pipelines: Option[];
  stages: Option[];
  pipelineId: string;
  stageKey: string;
  onPipeline: (id: string) => void;
  onStage: (key: string) => void;
  onSave: (rows: LeadRow[]) => Promise<void>;
  onClear: () => void;
};

const PRESENCE = {
  site: { label: 'Site próprio', icon: 'ti-world' },
  whatsapp: { label: 'Link de WhatsApp', icon: 'ti-brand-whatsapp' },
  social: { label: 'Só rede social', icon: 'ti-brand-instagram' },
  '': { label: 'Sem site', icon: 'ti-world-off' },
} as const;

function download(filename: string, content: string) {
  const url = URL.createObjectURL(new Blob([content], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

const LeadResults = ({
  rows,
  searching,
  saving,
  canChat,
  pipelines,
  stages,
  pipelineId,
  stageKey,
  onPipeline,
  onStage,
  onSave,
  onClear,
}: Props) => {
  const navigate = useNavigate();
  const [filter, setFilter] = useState('');
  const [sort, setSort] = useState<SortKey>('found');
  const [picked, setPicked] = useState<Set<string>>(new Set());

  const visible = useMemo(() => {
    const term = filter.trim().toLowerCase();
    const list = term
      ? rows.filter((r) =>
          [r.nome, r.categoria, r.endereco, r.telefone, r.site].some((v) => v?.toLowerCase().includes(term))
        )
      : [...rows];
    if (sort === 'rating') list.sort((a, b) => (b.rating ?? 0) - (a.rating ?? 0));
    if (sort === 'reviews') list.sort((a, b) => (b.avaliacoes ?? 0) - (a.avaliacoes ?? 0));
    if (sort === 'name') list.sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
    return list;
  }, [rows, filter, sort]);

  const pending = visible.filter((r) => !r.saved);
  const selected = pending.filter((r) => picked.has(r.id));
  // Sem nada marcado, o botão vale para todos os que estão à vista.
  const target = selected.length ? selected : pending;
  const allPicked = pending.length > 0 && selected.length === pending.length;

  const toggle = (id: string) =>
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  if (rows.length === 0) {
    return (
      <div className="crm-card">
        <div className="lead-empty">
          <i className={`ti ${searching ? 'ti-loader-2 lead-spin' : 'ti-map-search'}`} aria-hidden="true" />
          <strong>{searching ? 'Coletando empresas…' : 'Seus leads aparecem aqui'}</strong>
          <span>
            {searching
              ? 'Os resultados entram a cada cidade ou bairro concluído.'
              : 'Diga o que procura e onde. Só entram empresas que ainda não estão nos seus contatos ou conversas.'}
          </span>
        </div>
      </div>
    );
  }

  return (
    <div className="crm-card lead-results">
      <div className="lead-toolbar">
        <div className="crm-card-title">
          {rows.length} {rows.length === 1 ? 'lead' : 'leads'}
        </div>
        <label className="lead-filter">
          <i className="ti ti-search" aria-hidden="true" />
          <input
            type="search"
            placeholder="Filtrar na lista"
            aria-label="Filtrar na lista"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
        </label>
        <select className="lead-select" value={sort} onChange={(e) => setSort(e.target.value as SortKey)} aria-label="Ordenar">
          <option value="found">Ordem da busca</option>
          <option value="rating">Melhor nota</option>
          <option value="reviews">Mais avaliações</option>
          <option value="name">Nome</option>
        </select>
        <button type="button" className="crm-btn-secondary" onClick={() => download('leads.csv', toCsv(visible))}>
          <i className="ti ti-download" aria-hidden="true" />
          Exportar
        </button>
        <button type="button" className="crm-btn-secondary" onClick={onClear} disabled={searching}>
          Limpar lista
        </button>
      </div>

      <div className="lead-savebar">
        <label className="crm-checkbox-label">
          <input
            type="checkbox"
            checked={allPicked}
            disabled={!pending.length}
            onChange={() => setPicked(allPicked ? new Set() : new Set(pending.map((r) => r.id)))}
          />
          {selected.length ? `${selected.length} selecionado(s)` : 'Selecionar todos'}
        </label>
        <div className="lead-savebar-target">
          {pipelines.length > 1 ? (
            <select className="lead-select" value={pipelineId} onChange={(e) => onPipeline(e.target.value)} aria-label="Funil">
              {pipelines.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </select>
          ) : null}
          <select className="lead-select" value={stageKey} onChange={(e) => onStage(e.target.value)} aria-label="Etapa do funil">
            {stages.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="crm-btn-primary"
            disabled={saving || !target.length || !stageKey}
            onClick={() => void onSave(target).then(() => setPicked(new Set()))}
          >
            <i className="ti ti-user-plus" aria-hidden="true" />
            {saving
              ? 'Salvando…'
              : !pending.length
                ? 'Tudo salvo'
                : `Salvar ${target.length} em contatos`}
          </button>
        </div>
      </div>

      <ul className="lead-list">
        {visible.map((lead) => {
          const phone = leadPhone(lead);
          const presence = PRESENCE[lead.siteType ?? (lead.site ? 'site' : '')];
          return (
            <li key={lead.id} className={`lead-item${picked.has(lead.id) && !lead.saved ? ' picked' : ''}`}>
              <input
                type="checkbox"
                className="lead-check"
                aria-label={`Selecionar ${lead.nome}`}
                checked={Boolean(lead.saved) || picked.has(lead.id)}
                disabled={Boolean(lead.saved)}
                onChange={() => toggle(lead.id)}
              />
              <div className="lead-main">
                <span className="lead-name">{lead.nome}</span>
                <span className="lead-meta">
                  {lead.rating ? (
                    <span className="lead-rating">
                      <i className="ti ti-star" aria-hidden="true" />
                      {lead.rating.toLocaleString('pt-BR', { minimumFractionDigits: 1 })}
                      {lead.avaliacoes ? ` (${lead.avaliacoes.toLocaleString('pt-BR')})` : ''}
                    </span>
                  ) : null}
                  {[lead.categoria, lead.endereco].filter(Boolean).join(' · ')}
                </span>
              </div>
              <div className="lead-phone">
                {phone ? (
                  <>
                    <span>{phone}</span>
                    <small>{isMobileLead(lead) ? 'Celular' : 'Fixo'}</small>
                  </>
                ) : (
                  <small>Sem telefone</small>
                )}
              </div>
              <div className="lead-presence">
                {lead.site ? (
                  <a className="lead-tag" href={lead.site} target="_blank" rel="noopener noreferrer">
                    <i className={`ti ${presence.icon}`} aria-hidden="true" />
                    {presence.label}
                  </a>
                ) : (
                  <span className="lead-tag lead-tag-none">
                    <i className="ti ti-world-off" aria-hidden="true" />
                    {lead.siteUnverified || lead.rating === undefined ? 'Site não conferido' : 'Sem site'}
                  </span>
                )}
              </div>
              <div className="lead-actions">
                {lead.saved ? (
                  <span className="lead-saved">
                    <i className="ti ti-check" aria-hidden="true" />
                    {lead.saved.status === 'saved' ? 'Salvo' : 'Já existia'}
                  </span>
                ) : null}
                {lead.saved?.contactId && canChat && phone ? (
                  <button
                    type="button"
                    className="crm-action-btn"
                    onClick={() => navigate(`/admin/whatsapp?contato=${lead.saved?.contactId}`)}
                  >
                    <i className="ti ti-brand-whatsapp" aria-hidden="true" />
                    Conversar
                  </button>
                ) : null}
                {phone ? <CopyButton text={phone} label="Copiar telefone" compact /> : null}
                {lead.mapsUrl ? (
                  <a
                    className="crm-action-btn"
                    href={lead.mapsUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    title="Abrir no Google Maps"
                    aria-label={`Abrir ${lead.nome} no Google Maps`}
                  >
                    <i className="ti ti-map-pin" aria-hidden="true" />
                  </a>
                ) : null}
              </div>
            </li>
          );
        })}
      </ul>
      {visible.length === 0 ? <div className="kanban-empty">Nenhum lead com esse filtro.</div> : null}
    </div>
  );
};

export default LeadResults;
