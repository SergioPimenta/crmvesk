import { useEffect, useMemo, useState } from 'react';
import CrmLayout from '../components/crm/CrmLayout';
import { useNavigate } from 'react-router-dom';
import { useCrmData } from '../contexts/CrmDataContext';
import { useAuth } from '../contexts/AuthContext';
import { stageToContactEtapa } from '../utils/crmStage';
import ActivityModal, { type ActivityDefaults } from './agenda/ActivityModal';
import { useTeamMembers } from './agenda/useTeamMembers';
import { CreateContactModal, EditContactModal } from './contatos/ContactModals';
import ContactsTable from './contatos/ContactsTable';
import ContactsToolbar from './contatos/ContactsToolbar';
import ImportContactsModal from './contatos/ImportContactsModal';
import OwnerAssignBar from './contatos/OwnerAssignBar';
import { DEFAULT_FILTERS, type ContactFilters, type ContactTab } from './contatos/types';
import { useContactForm } from './contatos/useContactForm';
import { useContactsPage } from './contatos/useContactsPage';
import { useOwnerAssignment } from './contatos/useOwnerAssignment';

const TABS: ContactTab[] = ['Todos', 'Lead', 'Cliente', 'Prospect', 'Contatados'];
const TAB_LABEL: Record<ContactTab, string> = {
  Todos: 'Todos',
  Contatados: 'Contatados',
  Lead: 'Leads',
  Cliente: 'Clientes',
  Prospect: 'Prospects',
};

const Contatos = () => {
  const {
    contacts,
    pipelines,
    activePipelineId,
    addContact,
    updateContact,
    deleteContact,
    refreshCrmData,
  } = useCrmData();
  const { user: authUser, can } = useAuth();
  // "Ver os dados de toda a equipe": vê e distribui contatos de todos (antes: só administradores).
  const isAdmin = can('crm.view_all');

  const [activeTab, setActiveTab] = useState<ContactTab>('Todos');
  const [query, setQuery] = useState('');
  const [onlyUnowned, setOnlyUnowned] = useState(false);
  const [filters, setFilters] = useState<ContactFilters>(DEFAULT_FILTERS);
  const navigate = useNavigate();
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [isEditOpen, setIsEditOpen] = useState(false);
  const [isImportOpen, setIsImportOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [schedule, setSchedule] = useState<ActivityDefaults | null>(null);
  const members = useTeamMembers();

  // Lista paginada no servidor; recarrega quando o contexto muda (contato criado, editado, excluído, atribuído).
  const list = useContactsPage({ query, tab: activeTab, onlyUnowned, filters, refreshKey: contacts });
  const owners = useOwnerAssignment(isAdmin, refreshCrmData);
  const { clearSelection } = owners;
  const { form, setForm, formStages, sortedFormStages, stagesStatus, reloadStages, resetForm, loadForEdit } = useContactForm({
    isCreateOpen,
    pipelines,
    activePipelineId,
  });

  const pendingCount = useMemo(() => contacts.filter((c) => c.precisaFollowUp).length, [contacts]);
  // Só as etapas que existem nos contatos (funis podem ter nomes próprios).
  const etapas = useMemo(
    () => [...new Set(contacts.map((c) => c.etapa).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'pt-BR')),
    [contacts]
  );
  const hasFilters = Boolean(query.trim() || filters.etapa || filters.origem || onlyUnowned);
  const clearFilters = () => {
    setQuery('');
    setOnlyUnowned(false);
    setFilters((f) => ({ ...DEFAULT_FILTERS, ordem: f.ordem }));
  };

  // Mudou a busca ou um filtro: a seleção de contatos é descartada.
  useEffect(() => {
    clearSelection();
  }, [activeTab, list.debouncedQuery, onlyUnowned, filters.etapa, filters.origem, clearSelection]);

  const openCreate = () => {
    resetForm();
    setIsCreateOpen(true);
  };

  const openEdit = (id: string) => {
    const c = contacts.find((x) => x.id === id);
    if (!c) return;
    setEditingId(id);
    loadForEdit(c);
    setIsEditOpen(true);
  };

  const createContact = async (e: React.FormEvent) => {
    e.preventDefault();
    const stage = formStages.find((s) => s.stageKey === form.stageKey);
    const etapa = stage ? stageToContactEtapa(stage.stageKey, stage.titulo) : form.etapa;
    try {
      await addContact({
        nome: form.nome.trim(),
        email: form.email.trim(),
        telefone: form.telefone.trim(),
        site: form.site.trim(),
        tipo: form.tipo,
        etapa,
        precisaFollowUp: true,
        ultimaInteracao: 'Criado agora',
        pipelineId: form.pipelineId || undefined,
        stageKey: form.stageKey || undefined,
      });
      setIsCreateOpen(false);
    } catch (err: unknown) {
      alert(err instanceof Error ? err.message : 'Não foi possível salvar o contato.');
    }
  };

  // "Agendar" na ficha do contato: fecha a edição e abre a Agenda já com o contato.
  const scheduleForContact = () => {
    const contact = contacts.find((x) => x.id === editingId);
    if (!contact) return;
    const start = new Date();
    start.setMinutes(0, 0, 0);
    start.setHours(start.getHours() + 1);
    setIsEditOpen(false);
    setSchedule({
      start,
      end: new Date(start.getTime() + 60 * 60_000),
      allDay: false,
      titulo: `Contato com ${contact.nome}`,
      tipo: 'Follow-up',
      contatoId: contact.id,
    });
  };

  const handleDelete = async (id: string) => {
    const contact = contacts.find((c) => c.id === id);
    if (!contact) return;
    if (!window.confirm(`Excluir o contato "${contact.nome}"? Esta ação não pode ser desfeita.`)) return;
    try {
      await deleteContact(id);
      if (editingId === id) {
        setIsEditOpen(false);
        setEditingId(null);
      }
    } catch (err: unknown) {
      alert(err instanceof Error ? err.message : 'Não foi possível excluir o contato.');
    }
  };

  const saveEdit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingId) return;
    const current = contacts.find((x) => x.id === editingId);
    if (!current) return;
    updateContact(editingId, {
      ...current,
      nome: form.nome.trim(),
      email: form.email.trim(),
      telefone: form.telefone.trim(),
      site: form.site.trim(),
      tipo: form.tipo,
      etapa: form.etapa,
      ultimaInteracao: current.ultimaInteracao || 'Atualizado',
      precisaFollowUp: current.precisaFollowUp,
    });
    setIsEditOpen(false);
    setEditingId(null);
  };

  return (
    <CrmLayout>
      <div className="crm-page-header">
        <div>
          <h1 className="crm-page-title">
            Contatos <span>({list.total})</span>
          </h1>
          <div className="crm-page-sub">
            {pendingCount === 1 ? '1 contato aguardando retorno' : `${pendingCount} contatos aguardando retorno`}
          </div>
        </div>
        <div className="crm-page-actions">
          {can('crm.import') ? (
            <button type="button" className="crm-btn-secondary" onClick={() => setIsImportOpen(true)}>
              <i className="ti ti-file-spreadsheet" style={{ fontSize: 14 }} aria-hidden="true" />
              Importar planilha
            </button>
          ) : null}
          <button type="button" className="crm-btn-primary" onClick={openCreate}>
            <i className="ti ti-user-plus" style={{ fontSize: 14 }} aria-hidden="true" />
            Novo contato
          </button>
        </div>
      </div>

      <div className="crm-card">
        <div className="crm-tabs contacts-tabs" aria-label="Filtro de contatos">
          {TABS.map((tab) => (
            <button
              key={tab}
              type="button"
              className={`crm-tab${activeTab === tab ? ' active' : ''}`}
              onClick={() => setActiveTab(tab)}
            >
              {TAB_LABEL[tab]}
            </button>
          ))}
        </div>

        <ContactsToolbar
          query={query}
          onQueryChange={setQuery}
          filters={filters}
          onFiltersChange={setFilters}
          etapas={etapas}
          hasFilters={hasFilters}
          onClear={clearFilters}
        />

        {isAdmin && (list.unownedTotal > 0 || onlyUnowned || owners.selectedIds.size > 0 || owners.assignError) ? (
          <OwnerAssignBar
            unownedCount={list.unownedTotal}
            onlyUnowned={onlyUnowned}
            onToggleOnlyUnowned={() => setOnlyUnowned((v) => !v)}
            selectedCount={owners.selectedIds.size}
            members={owners.members}
            assignTarget={owners.assignTarget}
            onAssignTargetChange={owners.setAssignTarget}
            assigning={owners.assigning}
            assignError={owners.assignError}
            onAssign={() => void owners.assignSelected()}
            onClearSelection={owners.clearSelection}
          />
        ) : null}

        <ContactsTable
          rows={list.items}
          loading={list.loading}
          isAdmin={isAdmin}
          selectedIds={owners.selectedIds}
          onToggleSelected={owners.toggleSelected}
          onSelectAll={owners.selectAll}
          ownerName={owners.ownerName}
          hasFilters={hasFilters}
          onClearFilters={clearFilters}
          onEdit={openEdit}
          onOpenChat={can('whatsapp.access') ? (id) => navigate(`/admin/whatsapp?contato=${id}`) : undefined}
          onDelete={can('crm.delete') ? (id) => void handleDelete(id) : undefined}
          page={list.page}
          totalPages={list.totalPages}
          total={list.total}
          onPageChange={list.setPage}
        />
      </div>

      <ImportContactsModal
        open={isImportOpen}
        onClose={() => setIsImportOpen(false)}
        onImported={refreshCrmData}
      />

      <CreateContactModal
        open={isCreateOpen}
        form={form}
        setForm={setForm}
        pipelines={pipelines}
        sortedFormStages={sortedFormStages}
        stagesStatus={stagesStatus}
        onReloadStages={reloadStages}
        onClose={() => setIsCreateOpen(false)}
        onSubmit={createContact}
      />

      <EditContactModal
        open={isEditOpen}
        form={form}
        setForm={setForm}
        contactId={editingId}
        onSchedule={scheduleForContact}
        onClose={() => setIsEditOpen(false)}
        onSubmit={saveEdit}
      />

      <ActivityModal
        open={Boolean(schedule)}
        activity={null}
        defaults={schedule}
        members={members}
        currentUserId={authUser?.id}
        onClose={() => setSchedule(null)}
      />
    </CrmLayout>
  );
};

export default Contatos;
