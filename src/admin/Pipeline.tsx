import { useEffect, useMemo, useRef, useState } from 'react';
import CrmLayout from '../components/crm/CrmLayout';
import Modal from '../components/crm/Modal';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useCrmData, type StageKey } from '../contexts/CrmDataContext';
import { useAuth } from '../contexts/AuthContext';
import { formatBRL, groupDealsByStage, isDealClosed, parseDealValue, withDisplayColors } from '../utils/pipelineDeals';

const Pipeline = () => {
  const { can } = useAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const {
    deals,
    companies,
    getCompanyName,
    pipelines,
    stages,
    activePipelineId,
    setActivePipelineId,
    addPipeline,
    updatePipeline,
    deletePipeline,
    addStage,
    updateStage,
    deleteStage,
    addDeal,
    updateDeal,
    deleteDeal,
    updateDealStage,
  } = useCrmData();
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [isEditDealOpen, setIsEditDealOpen] = useState(false);
  const [editingDealId, setEditingDealId] = useState<string | null>(null);
  const [isStagesOpen, setIsStagesOpen] = useState(false);
  const [isNewPipelineOpen, setIsNewPipelineOpen] = useState(false);
  const [isRenamePipelineOpen, setIsRenamePipelineOpen] = useState(false);
  const [pipelineName, setPipelineName] = useState('');
  const [renamePipelineName, setRenamePipelineName] = useState('');
  const [newStage, setNewStage] = useState({ titulo: '', cor: '#7a7880' });
  const [form, setForm] = useState({
    titulo: '',
    empresaId: '',
    valor: '',
    prob: '20%',
    stageKey: 'prospeccao' as StageKey,
  });

  useEffect(() => {
    if (searchParams.get('newDeal') === '1') {
      openCreate();
      navigate('/admin/pipeline', { replace: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const stagesForActive = useMemo(() => stages.filter((s) => s.pipelineId === activePipelineId).sort((a, b) => a.pos - b.pos), [activePipelineId, stages]);
  // Só para o quadro: o modal de etapas usa as cores salvas, para não gravar a cor de exibição sem querer.
  const boardStages = useMemo(() => withDisplayColors(stagesForActive), [stagesForActive]);
  const dealsForActive = useMemo(() => deals.filter((d) => (activePipelineId ? d.pipelineId === activePipelineId : true)), [activePipelineId, deals]);

  const dealsByStage = useMemo(
    () => groupDealsByStage(dealsForActive, stagesForActive),
    [dealsForActive, stagesForActive]
  );

  const openDeals = useMemo(() => dealsForActive.filter((d) => !isDealClosed(d, stagesForActive)), [dealsForActive, stagesForActive]);
  const openCount = openDeals.length;
  const openValue = useMemo(() => openDeals.reduce((sum, d) => sum + parseDealValue(d.valor), 0), [openDeals]);

  useEffect(() => {
    if (!menuOpen) return undefined;
    const onPointer = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenuOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuOpen(false);
    };
    document.addEventListener('mousedown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [menuOpen]);

  const runMenu = (action: () => void) => {
    setMenuOpen(false);
    action();
  };

  const formatDealPhone = (phone?: string) => {
    if (!phone) return '—';
    const d = phone.replace(/\D/g, '');
    if (d.length === 11) return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
    if (d.length === 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
    return phone;
  };

  const onDropStage = (stageKey: StageKey) => {
    if (!draggingId) return;
    updateDealStage(draggingId, stageKey);
    setDraggingId(null);
    setDropTarget(null);
  };

  const resetForm = () =>
    setForm({
      titulo: '',
      empresaId: '',
      valor: '',
      prob: '20%',
      stageKey: stagesForActive[0]?.stageKey ?? 'prospeccao',
    });

  const openCreate = () => {
    resetForm();
    setIsCreateOpen(true);
  };

  const createDeal = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await addDeal({
        pipelineId: activePipelineId || undefined,
        titulo: form.titulo.trim(),
        empresaId: form.empresaId || undefined,
        valor: form.valor.trim() || 'R$0',
        prob: form.prob.trim() || '20%',
        stageKey: form.stageKey,
      });
      setIsCreateOpen(false);
    } catch (err: unknown) {
      alert(err instanceof Error ? err.message : 'Não foi possível salvar o negócio.');
    }
  };

  const openEditDeal = (dealId: string) => {
    const d = deals.find((x) => x.id === dealId);
    if (!d) return;
    setEditingDealId(dealId);
    setForm({
      titulo: d.titulo,
      empresaId: d.empresaId ?? '',
      valor: d.valor,
      prob: d.prob,
      stageKey: d.stageKey,
    });
    setIsEditDealOpen(true);
  };

  const saveEditDeal = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingDealId) return;
    const current = deals.find((x) => x.id === editingDealId);
    if (!current) return;
    updateDeal(editingDealId, {
      pipelineId: current.pipelineId ?? activePipelineId ?? undefined,
      titulo: form.titulo.trim(),
      empresaId: form.empresaId || undefined,
      valor: form.valor.trim() || 'R$0',
      prob: form.prob.trim() || '20%',
      stageKey: form.stageKey,
    });
    setIsEditDealOpen(false);
    setEditingDealId(null);
  };

  const handleDeleteDeal = async (dealId: string) => {
    const d = deals.find((x) => x.id === dealId);
    if (!d) return;
    if (!window.confirm(`Excluir o negócio "${d.titulo}"?`)) return;
    try {
      await deleteDeal(dealId);
      if (editingDealId === dealId) {
        setIsEditDealOpen(false);
        setEditingDealId(null);
      }
    } catch (err: unknown) {
      alert(err instanceof Error ? err.message : 'Não foi possível excluir o negócio.');
    }
  };

  const openStages = () => setIsStagesOpen(true);

  const createPipeline = (e: React.FormEvent) => {
    e.preventDefault();
    if (!pipelineName.trim()) return;
    addPipeline({ nome: pipelineName.trim() });
    setPipelineName('');
    setIsNewPipelineOpen(false);
  };

  const createStage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activePipelineId) return;
    if (!newStage.titulo.trim()) return;
    try {
      await addStage(activePipelineId, {
        stageKey: newStage.titulo,
        titulo: newStage.titulo.trim(),
        cor: newStage.cor,
      });
      setNewStage({ titulo: '', cor: '#7a7880' });
    } catch (err: unknown) {
      alert(err instanceof Error ? err.message : 'Não foi possível salvar a etapa.');
    }
  };

  const moveStage = (stageId: string, dir: -1 | 1) => {
    const list = stagesForActive;
    const idx = list.findIndex((s) => s.id === stageId);
    const next = idx + dir;
    if (idx < 0 || next < 0 || next >= list.length) return;
    const a = list[idx];
    const b = list[next];
    updateStage(a.pipelineId, a.id, { ...a, pos: b.pos });
    updateStage(b.pipelineId, b.id, { ...b, pos: a.pos });
  };

  const activePipeline = pipelines.find((p) => p.id === activePipelineId);
  const canDeletePipeline = pipelines.length > 1 && Boolean(activePipelineId);
  const canDeleteStage = stagesForActive.length > 1;

  const openRenamePipeline = () => {
    if (!activePipeline) return;
    setRenamePipelineName(activePipeline.nome);
    setIsRenamePipelineOpen(true);
  };

  const saveRenamePipeline = (e: React.FormEvent) => {
    e.preventDefault();
    if (!activePipelineId || !activePipeline) return;
    const nome = renamePipelineName.trim();
    if (!nome) return;
    updatePipeline(activePipelineId, { nome, isDefault: activePipeline.isDefault });
    setIsRenamePipelineOpen(false);
  };

  const handleDeletePipeline = async () => {
    if (!activePipelineId || !activePipeline) return;
    const dealCount = dealsForActive.length;
    const msg =
      dealCount > 0
        ? `Excluir o funil "${activePipeline.nome}"? ${dealCount} negócio(s) deste funil serão removidos permanentemente.`
        : `Excluir o funil "${activePipeline.nome}"?`;
    if (!window.confirm(msg)) return;
    try {
      await deletePipeline(activePipelineId);
    } catch (err: unknown) {
      alert(err instanceof Error ? err.message : 'Não foi possível excluir o funil.');
    }
  };

  const handleDeleteStage = async (stageId: string) => {
    if (!activePipelineId || !canDeleteStage) return;
    const stage = stagesForActive.find((s) => s.id === stageId);
    if (!stage) return;
    const fallback = stagesForActive.find((s) => s.id !== stageId);
    const inStage = dealsForActive.filter((d) => d.stageKey === stage.stageKey).length;
    const msg =
      inStage > 0 && fallback
        ? `Excluir a etapa "${stage.titulo}"? ${inStage} negócio(s) serão movidos para "${fallback.titulo}".`
        : `Excluir a etapa "${stage.titulo}"?`;
    if (!window.confirm(msg)) return;
    try {
      await deleteStage(activePipelineId, stageId);
    } catch (err: unknown) {
      alert(err instanceof Error ? err.message : 'Não foi possível excluir a etapa.');
    }
  };

  return (
    <CrmLayout>
      <div className="crm-page-header pipeline-header">
        <div className="pipeline-heading">
          <h1 className="crm-page-title">Funil de vendas</h1>
          <div className="pipeline-summary">
            <span>
              <strong>{openCount}</strong> {openCount === 1 ? 'negócio em aberto' : 'negócios em aberto'}
            </span>
            {openValue > 0 ? (
              <span>
                <strong>{formatBRL(openValue)}</strong> em negociação
              </span>
            ) : null}
          </div>
        </div>
        <div className="crm-page-actions">
          {pipelines.length > 1 ? (
            <label className="pipeline-switch">
              <span className="sr-only">Funil exibido</span>
              <select value={activePipelineId ?? ''} onChange={(e) => setActivePipelineId(e.target.value || null)}>
                {pipelines.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.nome}
                  </option>
                ))}
              </select>
              <i className="ti ti-chevron-down" aria-hidden="true" />
            </label>
          ) : null}

          {can('crm.pipelines') ? (
          <div className="pipeline-menu" ref={menuRef}>
            <button
              type="button"
              className="crm-btn-secondary"
              aria-haspopup="true"
              aria-expanded={menuOpen}
              onClick={() => setMenuOpen((v) => !v)}
            >
              <i className="ti ti-adjustments-horizontal" aria-hidden="true" />
              Ajustar funil
            </button>
            {menuOpen ? (
              <div className="pipeline-menu-panel" role="menu">
                <button type="button" role="menuitem" onClick={() => runMenu(openStages)} disabled={!activePipelineId}>
                  <i className="ti ti-columns-3" aria-hidden="true" />
                  Configurar etapas
                </button>
                <button type="button" role="menuitem" onClick={() => runMenu(openRenamePipeline)} disabled={!activePipelineId}>
                  <i className="ti ti-pencil" aria-hidden="true" />
                  Renomear funil
                </button>
                <button type="button" role="menuitem" onClick={() => runMenu(() => setIsNewPipelineOpen(true))}>
                  <i className="ti ti-plus" aria-hidden="true" />
                  Criar outro funil
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className="danger"
                  onClick={() => runMenu(() => void handleDeletePipeline())}
                  disabled={!canDeletePipeline}
                  title={canDeletePipeline ? undefined : 'É necessário manter pelo menos um funil'}
                >
                  <i className="ti ti-trash" aria-hidden="true" />
                  Excluir este funil
                </button>
              </div>
            ) : null}
          </div>
          ) : null}

          <button type="button" className="crm-btn-primary" onClick={openCreate}>
            <i className="ti ti-plus" aria-hidden="true" />
            Novo negócio
          </button>
        </div>
      </div>

      <div className="kanban-board" aria-label="Funil de vendas em kanban">
        {boardStages.map((s) => {
          const items = dealsByStage.get(s.stageKey) ?? [];
          const total = items.reduce((sum, d) => sum + parseDealValue(d.valor), 0);
          return (
            <section
              key={s.stageKey}
              className={`kanban-col${dropTarget === s.stageKey ? ' drop-target' : ''}`}
              style={{ ['--stage' as string]: s.cor }}
              onDragOver={(e) => {
                e.preventDefault();
                if (dropTarget !== s.stageKey) setDropTarget(s.stageKey);
              }}
              onDragLeave={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget as Node)) setDropTarget(null);
              }}
              onDrop={() => onDropStage(s.stageKey)}
              aria-label={`Etapa ${s.titulo}`}
            >
              <div className="kanban-col-head">
                <div className="kanban-col-title">
                  <span className="pipeline-dot" aria-hidden="true" />
                  <span>{s.titulo}</span>
                  <span className="kanban-count">{items.length}</span>
                </div>
                {total > 0 ? <div className="kanban-col-total">{formatBRL(total, { compact: true })}</div> : null}
              </div>

              <div className="kanban-col-body" role="list">
                {items.map((d) => {
                  const empresa = d.empresaId ? getCompanyName(d.empresaId) : '';
                  const nome = d.contatoNome || d.titulo;
                  const valor = parseDealValue(d.valor);
                  const subtitulo = d.contatoNome && d.titulo && d.titulo !== d.contatoNome ? d.titulo : empresa && empresa !== '—' ? empresa : '';
                  return (
                    <article
                      key={d.id}
                      className={`kanban-card deal-card${draggingId === d.id ? ' dragging' : ''}`}
                      draggable
                      onDragStart={() => setDraggingId(d.id)}
                      onDragEnd={() => {
                        setDraggingId(null);
                        setDropTarget(null);
                      }}
                      role="listitem"
                      aria-label={nome}
                    >
                      <div className="deal-card-name">{nome}</div>
                      {subtitulo ? <div className="deal-card-sub">{subtitulo}</div> : null}
                      {d.contatoTelefone ? (
                        <div className="deal-card-phone">
                          <i className="ti ti-phone" aria-hidden="true" />
                          {formatDealPhone(d.contatoTelefone)}
                        </div>
                      ) : null}
                      <div className="deal-card-foot">
                        {valor > 0 ? <span className="deal-card-value">{formatBRL(valor)}</span> : null}
                        {d.prob ? <span className="deal-card-prob">{d.prob}</span> : null}
                        <div className="deal-card-actions">
                          {d.contatoId ? (
                            <button
                              type="button"
                              className="deal-card-action chat"
                              onMouseDown={(e) => e.stopPropagation()}
                              onClick={() => navigate(`/admin/whatsapp?contato=${d.contatoId}`)}
                              aria-label={`Abrir conversa com ${nome}`}
                              title="Abrir conversa"
                            >
                              <i className="ti ti-brand-whatsapp" aria-hidden="true" />
                            </button>
                          ) : null}
                          <button
                            type="button"
                            className="deal-card-action"
                            onMouseDown={(e) => e.stopPropagation()}
                            onClick={() => openEditDeal(d.id)}
                            aria-label={`Editar ${d.titulo}`}
                            title="Editar negócio"
                          >
                            <i className="ti ti-pencil" aria-hidden="true" />
                          </button>
                        </div>
                      </div>
                    </article>
                  );
                })}
                {items.length === 0 ? <div className="kanban-empty">Arraste um negócio para cá</div> : null}
              </div>
            </section>
          );
        })}
      </div>

      <Modal
        open={isCreateOpen}
        title="Novo negócio"
        description="Crie uma oportunidade e escolha a etapa inicial do funil."
        onClose={() => setIsCreateOpen(false)}
      >
        <form className="crm-form" onSubmit={createDeal}>
          <div className="crm-field" style={{ gridColumn: '1 / -1' }}>
            <label htmlFor="d_titulo">Título</label>
            <input
              id="d_titulo"
              value={form.titulo}
              onChange={(e) => setForm((p) => ({ ...p, titulo: e.target.value }))}
              placeholder="Ex: Implantação CRM"
              required
            />
          </div>
          <div className="crm-field">
            <label htmlFor="d_empresa">Empresa</label>
            <select id="d_empresa" value={form.empresaId} onChange={(e) => setForm((p) => ({ ...p, empresaId: e.target.value }))} required>
              <option value="">— Selecione —</option>
              {companies.map((co) => (
                <option key={co.id} value={co.id}>
                  {co.nome}
                </option>
              ))}
            </select>
          </div>
          <div className="crm-field">
            <label htmlFor="d_valor">Valor</label>
            <input id="d_valor" value={form.valor} onChange={(e) => setForm((p) => ({ ...p, valor: e.target.value }))} placeholder="Ex: R$45k" />
          </div>
          <div className="crm-field">
            <label htmlFor="d_prob">Probabilidade</label>
            <input id="d_prob" value={form.prob} onChange={(e) => setForm((p) => ({ ...p, prob: e.target.value }))} placeholder="Ex: 40%" />
          </div>
          <div className="crm-field">
            <label htmlFor="d_stage">Etapa</label>
            <select id="d_stage" value={form.stageKey} onChange={(e) => setForm((p) => ({ ...p, stageKey: e.target.value }))}>
              {stagesForActive.map((s) => (
                <option key={s.stageKey} value={s.stageKey}>
                  {s.titulo}
                </option>
              ))}
            </select>
          </div>

          <div className="crm-form-actions" style={{ gridColumn: '1 / -1' }}>
            <button type="button" className="crm-btn-secondary" onClick={() => setIsCreateOpen(false)}>
              Cancelar
            </button>
            <button type="submit" className="crm-btn-primary" style={{ marginLeft: 'auto' }}>
              Criar negócio
            </button>
          </div>
        </form>
      </Modal>

      <Modal
        open={isEditDealOpen}
        title="Editar negócio"
        description="Atualize os dados do negócio no funil."
        onClose={() => {
          setIsEditDealOpen(false);
          setEditingDealId(null);
        }}
      >
        <form className="crm-form" onSubmit={saveEditDeal}>
          <div className="crm-field" style={{ gridColumn: '1 / -1' }}>
            <label htmlFor="ed_titulo">Título</label>
            <input
              id="ed_titulo"
              value={form.titulo}
              onChange={(e) => setForm((p) => ({ ...p, titulo: e.target.value }))}
              required
            />
          </div>
          <div className="crm-field">
            <label htmlFor="ed_empresa">Empresa</label>
            <select id="ed_empresa" value={form.empresaId} onChange={(e) => setForm((p) => ({ ...p, empresaId: e.target.value }))}>
              <option value="">— Selecione —</option>
              {companies.map((co) => (
                <option key={co.id} value={co.id}>
                  {co.nome}
                </option>
              ))}
            </select>
          </div>
          <div className="crm-field">
            <label htmlFor="ed_valor">Valor</label>
            <input id="ed_valor" value={form.valor} onChange={(e) => setForm((p) => ({ ...p, valor: e.target.value }))} />
          </div>
          <div className="crm-field">
            <label htmlFor="ed_prob">Probabilidade</label>
            <input id="ed_prob" value={form.prob} onChange={(e) => setForm((p) => ({ ...p, prob: e.target.value }))} />
          </div>
          <div className="crm-field">
            <label htmlFor="ed_stage">Etapa</label>
            <select id="ed_stage" value={form.stageKey} onChange={(e) => setForm((p) => ({ ...p, stageKey: e.target.value }))}>
              {stagesForActive.map((s) => (
                <option key={s.stageKey} value={s.stageKey}>
                  {s.titulo}
                </option>
              ))}
            </select>
          </div>
          <div className="crm-form-actions" style={{ gridColumn: '1 / -1' }}>
            {can('crm.delete') ? (
              <button
                type="button"
                className="crm-btn-secondary crm-btn-danger"
                onClick={() => editingDealId && void handleDeleteDeal(editingDealId)}
              >
                Excluir
              </button>
            ) : null}
            <button type="button" className="crm-btn-secondary" onClick={() => setIsEditDealOpen(false)}>
              Cancelar
            </button>
            <button type="submit" className="crm-btn-primary" style={{ marginLeft: 'auto' }}>
              Salvar
            </button>
          </div>
        </form>
      </Modal>

      <Modal
        open={isStagesOpen}
        title="Configurar etapas"
        description="Crie, renomeie e reordene as colunas do funil."
        onClose={() => setIsStagesOpen(false)}
      >
        <div className="crm-card" style={{ padding: 12, background: 'transparent', border: 'none' }}>
          {stagesForActive.length === 0 ? <div className="kanban-empty">Este funil ainda não tem etapas.</div> : null}
          {stagesForActive.map((s) => (
            <div key={s.id} className="agenda-item" style={{ alignItems: 'center' }}>
              <span className="pipeline-dot" style={{ background: s.cor }} />
              <input
                value={s.titulo}
                onChange={(e) => updateStage(s.pipelineId, s.id, { ...s, titulo: e.target.value })}
                className="crm-btn-secondary"
                style={{ width: '100%' }}
              />
              <input type="color" value={s.cor} onChange={(e) => updateStage(s.pipelineId, s.id, { ...s, cor: e.target.value })} />
              <button type="button" className="crm-action-btn" onClick={() => moveStage(s.id, -1)} aria-label="Mover para cima">
                ↑
              </button>
              <button type="button" className="crm-action-btn" onClick={() => moveStage(s.id, 1)} aria-label="Mover para baixo">
                ↓
              </button>
              <button
                type="button"
                className="crm-action-btn crm-action-btn-danger"
                onClick={() => void handleDeleteStage(s.id)}
                disabled={!canDeleteStage}
                aria-label={`Excluir etapa ${s.titulo}`}
                title={canDeleteStage ? 'Excluir etapa' : 'O funil precisa ter pelo menos uma etapa'}
              >
                <i className="ti ti-trash" style={{ fontSize: 15 }} aria-hidden="true" />
              </button>
            </div>
          ))}

          <form className="crm-form" onSubmit={createStage} style={{ marginTop: 10 }}>
            <div className="crm-field" style={{ gridColumn: '1 / -1' }}>
              <label htmlFor="ns_titulo">Nova etapa</label>
              <input id="ns_titulo" value={newStage.titulo} onChange={(e) => setNewStage((p) => ({ ...p, titulo: e.target.value }))} />
            </div>
            <div className="crm-field">
              <label htmlFor="ns_cor">Cor</label>
              <input id="ns_cor" type="color" value={newStage.cor} onChange={(e) => setNewStage((p) => ({ ...p, cor: e.target.value }))} />
            </div>
            <div className="crm-form-actions" style={{ gridColumn: '1 / -1' }}>
              <button type="submit" className="crm-btn-primary" style={{ marginLeft: 'auto' }}>
                Adicionar etapa
              </button>
            </div>
          </form>
        </div>
      </Modal>

      <Modal
        open={isRenamePipelineOpen}
        title="Renomear funil"
        description="Altere o nome do funil selecionado."
        onClose={() => setIsRenamePipelineOpen(false)}
      >
        <form className="crm-form" onSubmit={saveRenamePipeline}>
          <div className="crm-field" style={{ gridColumn: '1 / -1' }}>
            <label htmlFor="pl_rename">Nome do funil</label>
            <input
              id="pl_rename"
              value={renamePipelineName}
              onChange={(e) => setRenamePipelineName(e.target.value)}
              required
              autoFocus
            />
          </div>
          <div className="crm-form-actions" style={{ gridColumn: '1 / -1' }}>
            <button type="button" className="crm-btn-secondary" onClick={() => setIsRenamePipelineOpen(false)}>
              Cancelar
            </button>
            <button type="submit" className="crm-btn-primary" style={{ marginLeft: 'auto' }}>
              Salvar
            </button>
          </div>
        </form>
      </Modal>

      <Modal open={isNewPipelineOpen} title="Novo funil" description="Crie um novo funil de vendas." onClose={() => setIsNewPipelineOpen(false)}>
        <form className="crm-form" onSubmit={createPipeline}>
          <div className="crm-field" style={{ gridColumn: '1 / -1' }}>
            <label htmlFor="pl_nome">Nome do funil</label>
            <input id="pl_nome" value={pipelineName} onChange={(e) => setPipelineName(e.target.value)} required />
          </div>
          <div className="crm-form-actions" style={{ gridColumn: '1 / -1' }}>
            <button type="button" className="crm-btn-secondary" onClick={() => setIsNewPipelineOpen(false)}>
              Cancelar
            </button>
            <button type="submit" className="crm-btn-primary" style={{ marginLeft: 'auto' }}>
              Criar funil
            </button>
          </div>
        </form>
      </Modal>
    </CrmLayout>
  );
};

export default Pipeline;

