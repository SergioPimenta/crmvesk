import type { PipelineStage } from '../../contexts/CrmDataContext';
import { initials, type ListTab, type WaConversation } from './types';

type Props = {
  query: string;
  onQueryChange: (q: string) => void;
  onRefresh: () => void;
  listTab: ListTab;
  onListTabChange: (tab: ListTab) => void;
  waitingChats: WaConversation[];
  ongoingChats: WaConversation[];
  closedChats: WaConversation[];
  /** Conversas da aba selecionada. */
  tabChats: WaConversation[];
  /** Etapas do funil ativo, pra filtrar as conversas por etapa. */
  stages: PipelineStage[];
  stageFilter: string | null;
  onStageFilterChange: (stageKey: string | null) => void;
  /** Quantas conversas (já considerando a busca) estão em cada etapa. */
  stageCounts: Map<string, number>;
  /** Etapa do funil do contato da conversa (se ele tiver negócio). */
  stageOf: (contatoId?: string | number | null) => PipelineStage | undefined;
  loading: boolean;
  activeId?: string;
  authUserId?: number | string;
  claimingId: string | null;
  onSelect: (id: string) => void;
  onClaim: (id: string) => void;
  onOpenContactPicker: () => void;
  /** Ausente quando o perfil não permite disparos em massa. */
  onOpenBulk?: () => void;
  onOpenNewAttendance: () => void;
  /** Aviso sonoro de nova conversa em Aguardando. */
  soundOn: boolean;
  onToggleSound: () => void;
  onOpenQuickReplies: () => void;
  /** Conversas fixadas por quem está logado (aparecem no topo de cada fila). */
  pinnedIds: Set<string>;
  onTogglePin: (id: string) => void;
  /** Ids marcados para finalizar em massa; null = fora do modo de seleção. */
  selectedIds: Set<string> | null;
  /** Marcadas que ainda estão nesta fila (inclui as escondidas pela busca ou pelo filtro). */
  selectedCount: number;
  onStartSelection: () => void;
  onCancelSelection: () => void;
  onToggleSelected: (id: string) => void;
  onToggleSelectAll: (on: boolean) => void;
  onFinishSelected: () => void;
  /** Resultado da última finalização em massa. */
  notice: string;
  onDismissNotice: () => void;
};

const QUEUE_EMPTY: Record<ListTab, string> = {
  aguardando: 'Ninguém esperando atendimento agora.',
  andamento: 'Nenhuma conversa em andamento.',
  finalizados: 'Nenhuma conversa finalizada ainda.',
};

/** Coluna da esquerda: busca, filas de atendimento, filtro por etapa do funil e lista de conversas. */
const ConversationList = ({
  query,
  onQueryChange,
  onRefresh,
  listTab,
  onListTabChange,
  waitingChats,
  ongoingChats,
  closedChats,
  tabChats,
  stages,
  stageFilter,
  onStageFilterChange,
  stageCounts,
  stageOf,
  loading,
  activeId,
  authUserId,
  claimingId,
  onSelect,
  onClaim,
  onOpenContactPicker,
  onOpenBulk,
  onOpenNewAttendance,
  soundOn,
  onToggleSound,
  onOpenQuickReplies,
  pinnedIds,
  onTogglePin,
  selectedIds,
  selectedCount,
  onStartSelection,
  onCancelSelection,
  onToggleSelected,
  onToggleSelectAll,
  onFinishSelected,
  notice,
  onDismissNotice,
}: Props) => {
  const canSelect = listTab !== 'finalizados';
  const selecting = canSelect && selectedIds !== null;
  const visibleSelected = selecting ? tabChats.filter((c) => selectedIds.has(c.id)).length : 0;
  const allSelected = tabChats.length > 0 && visibleSelected === tabChats.length;
  const hiddenSelected = selecting ? selectedCount - visibleSelected : 0;
  const queues: { key: ListTab; label: string; count: number }[] = [
    { key: 'aguardando', label: 'Aguardando', count: waitingChats.length },
    { key: 'andamento', label: 'Em andamento', count: ongoingChats.length },
    { key: 'finalizados', label: 'Finalizadas', count: closedChats.length },
  ];

  return (
    <div className="wa-list crm-card inbox-list" aria-label="Lista de conversas">
      <div className="wa-list-header">
        <h1 className="wa-list-title">Conversas</h1>
        <div className="wa-list-header-actions">
          <button
            type="button"
            className={`crm-icon-btn wa-list-icon-btn${soundOn ? ' active' : ''}`}
            title={soundOn ? 'Aviso sonoro ligado (clique para desligar)' : 'Aviso sonoro desligado (clique para ligar)'}
            aria-label={soundOn ? 'Desligar aviso sonoro de novas conversas' : 'Ligar aviso sonoro de novas conversas'}
            aria-pressed={soundOn}
            onClick={onToggleSound}
          >
            <i className={`ti ${soundOn ? 'ti-bell-ringing' : 'ti-bell-off'}`} aria-hidden="true" />
          </button>
          <button type="button" className="crm-icon-btn wa-list-icon-btn" title="Respostas rápidas" aria-label="Gerenciar respostas rápidas" onClick={onOpenQuickReplies}>
            <i className="ti ti-bolt" aria-hidden="true" />
          </button>
          <button type="button" className="crm-icon-btn wa-list-icon-btn" title="Listagem de contatos" aria-label="Abrir listagem de contatos" onClick={onOpenContactPicker}>
            <i className="ti ti-address-book" aria-hidden="true" />
          </button>
          {onOpenBulk ? (
            <button type="button" className="crm-icon-btn wa-list-icon-btn" title="Disparos em massa" aria-label="Disparos em massa" onClick={onOpenBulk}>
              <i className="ti ti-broadcast" aria-hidden="true" />
            </button>
          ) : null}
          <button type="button" className="crm-icon-btn wa-list-icon-btn" title="Atualizar conversas" aria-label="Atualizar conversas" onClick={onRefresh}>
            <i className="ti ti-refresh" aria-hidden="true" />
          </button>
        </div>
      </div>

      <div className="wa-list-tools">
        <div className="wa-list-search" role="search">
          <i className="ti ti-search" aria-hidden="true" />
          <input value={query} onChange={(e) => onQueryChange(e.target.value)} placeholder="Buscar por nome, número ou mensagem" aria-label="Buscar conversas" />
        </div>
        <button type="button" className="crm-btn-primary wa-new-chat-btn" title="Iniciar novo atendimento" aria-label="Iniciar novo atendimento" onClick={onOpenNewAttendance}>
          <i className="ti ti-message-plus" aria-hidden="true" />
          <span>Nova</span>
        </button>
      </div>

      <div className="wa-queues" role="tablist" aria-label="Fila de atendimento">
        {queues.map((q) => (
          <button
            key={q.key}
            type="button"
            role="tab"
            aria-selected={listTab === q.key}
            className={`wa-queue${listTab === q.key ? ' active' : ''}${q.key === 'aguardando' && q.count > 0 ? ' attention' : ''}`}
            onClick={() => onListTabChange(q.key)}
          >
            <span>{q.label}</span>
            <span className="wa-queue-count">{q.count}</span>
          </button>
        ))}
      </div>

      {stages.length > 0 ? (
        <label className="wa-stage-filter">
          <span className="wa-stage-filter-dot" style={{ background: stages.find((s) => s.stageKey === stageFilter)?.cor ?? 'transparent' }} aria-hidden="true" />
          <span className="sr-only">Filtrar por etapa do funil</span>
          <select value={stageFilter ?? ''} onChange={(e) => onStageFilterChange(e.target.value || null)}>
            <option value="">Todas as etapas do funil</option>
            {stages.map((s) => (
              <option key={s.stageKey} value={s.stageKey}>
                {s.titulo} ({stageCounts.get(s.stageKey) ?? 0})
              </option>
            ))}
          </select>
          <i className="ti ti-chevron-down" aria-hidden="true" />
        </label>
      ) : null}

      {canSelect && !selecting && tabChats.length > 0 ? (
        <button type="button" className="wa-select-start" onClick={onStartSelection}>
          <i className="ti ti-list-check" aria-hidden="true" />
          Selecionar conversas
        </button>
      ) : null}

      {selecting ? (
        <div className="wa-bulk-bar" role="region" aria-label="Finalizar em massa">
          <div className="wa-bulk-bar-row">
            <label className="wa-bulk-all">
              <input
                type="checkbox"
                checked={allSelected}
                disabled={tabChats.length === 0}
                ref={(el) => {
                  if (el) el.indeterminate = visibleSelected > 0 && !allSelected;
                }}
                onChange={() => onToggleSelectAll(!allSelected)}
              />
              <span>Selecionar todas ({tabChats.length})</span>
            </label>
            <button type="button" className="wa-bulk-cancel" onClick={onCancelSelection}>
              Cancelar
            </button>
          </div>
          <button type="button" className="crm-btn-primary wa-bulk-finish" disabled={selectedCount === 0} onClick={onFinishSelected}>
            <i className="ti ti-check" aria-hidden="true" />
            {selectedCount === 0 ? 'Marque as conversas' : `Finalizar ${selectedCount === 1 ? '1 conversa' : `${selectedCount} conversas`}`}
          </button>
          {hiddenSelected > 0 ? (
            <p className="wa-bulk-hint">{hiddenSelected} das marcadas estão fora da busca ou do filtro.</p>
          ) : null}
        </div>
      ) : null}

      {notice ? (
        <div className="wa-bulk-notice" role="status">
          <span>{notice}</span>
          <button type="button" aria-label="Fechar aviso" onClick={onDismissNotice}>
            <i className="ti ti-x" aria-hidden="true" />
          </button>
        </div>
      ) : null}

      {loading ? <div className="kanban-empty">Carregando…</div> : null}

      <div className="inbox-items" role="list">
        {tabChats.map((c) => {
          const stage = stageOf(c.contatoId);
          const pinned = pinnedIds.has(c.id);
          const outroResponsavel = listTab !== 'aguardando' && c.assignedTo && c.assignedTo !== String(authUserId);
          const checked = selecting && selectedIds.has(c.id);
          const activate = () => (selecting ? onToggleSelected(c.id) : onSelect(c.id));
          return (
            <div
              key={c.id}
              className={`inbox-item wa-conv-item${activeId === c.id && !selecting ? ' active' : ''}${c.unread > 0 ? ' unread' : ''}${pinned ? ' pinned' : ''}${checked ? ' checked' : ''}`}
              onClick={activate}
              onKeyDown={(e) => {
                if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
                  e.preventDefault();
                  activate();
                }
              }}
              role="listitem"
              tabIndex={0}
            >
              <div className="wa-conv-row">
                {selecting ? (
                  <input
                    type="checkbox"
                    className="wa-conv-check"
                    checked={checked}
                    aria-label={`Selecionar conversa com ${c.nome}`}
                    onClick={(e) => e.stopPropagation()}
                    onChange={() => onToggleSelected(c.id)}
                  />
                ) : null}
                <div className="wa-avatar">{initials(c.nome)}</div>
                <div className="wa-conv-body">
                  <div className="inbox-row">
                    <div className="inbox-from">{c.nome}</div>
                    <button
                      type="button"
                      className={`wa-conv-pin${pinned ? ' active' : ''}`}
                      title={pinned ? 'Desafixar conversa' : 'Fixar no topo'}
                      aria-label={pinned ? `Desafixar conversa com ${c.nome}` : `Fixar conversa com ${c.nome}`}
                      aria-pressed={pinned}
                      onClick={(e) => {
                        e.stopPropagation();
                        onTogglePin(c.id);
                      }}
                    >
                      <i className={`ti ${pinned ? 'ti-pinned' : 'ti-pin'}`} aria-hidden="true" />
                    </button>
                    <div className="inbox-when">{c.when}</div>
                  </div>
                  <div className="wa-conv-preview">
                    <span className="inbox-preview">{c.lastMessage}</span>
                    {c.unread > 0 ? <span className="wa-unread">{c.unread}</span> : null}
                  </div>
                  {stage || outroResponsavel ? (
                    <div className="wa-conv-tags">
                      {stage ? (
                        <span className="wa-stage-pill" style={{ ['--stage' as string]: stage.cor }}>
                          {stage.titulo}
                        </span>
                      ) : null}
                      {outroResponsavel ? <span className="wa-assignee-tag">{c.assignedToName || 'Outro usuário'}</span> : null}
                    </div>
                  ) : null}
                  {listTab === 'aguardando' && !selecting ? (
                    <button
                      type="button"
                      className="wa-claim-btn"
                      disabled={claimingId === c.id}
                      onClick={(e) => {
                        e.stopPropagation();
                        void onClaim(c.id);
                      }}
                    >
                      <i className="ti ti-user-check" aria-hidden="true" />
                      {claimingId === c.id ? 'Assumindo…' : 'Assumir conversa'}
                    </button>
                  ) : null}
                </div>
              </div>
            </div>
          );
        })}
        {!loading && tabChats.length === 0 ? <div className="kanban-empty">{QUEUE_EMPTY[listTab]}</div> : null}
      </div>
    </div>
  );
};

export default ConversationList;
