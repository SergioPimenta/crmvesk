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
}: Props) => {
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

      {loading ? <div className="kanban-empty">Carregando…</div> : null}

      <div className="inbox-items" role="list">
        {tabChats.map((c) => {
          const stage = stageOf(c.contatoId);
          const pinned = pinnedIds.has(c.id);
          const outroResponsavel = listTab !== 'aguardando' && c.assignedTo && c.assignedTo !== String(authUserId);
          return (
            <div
              key={c.id}
              className={`inbox-item wa-conv-item${activeId === c.id ? ' active' : ''}${c.unread > 0 ? ' unread' : ''}${pinned ? ' pinned' : ''}`}
              onClick={() => onSelect(c.id)}
              onKeyDown={(e) => {
                if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
                  e.preventDefault();
                  onSelect(c.id);
                }
              }}
              role="listitem"
              tabIndex={0}
            >
              <div className="wa-conv-row">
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
                  {listTab === 'aguardando' ? (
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
