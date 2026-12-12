import { useCallback, useEffect, useState, type FormEvent } from 'react';
import CrmLayout from '../components/crm/CrmLayout';
import Modal from '../components/crm/Modal';
import { useAuth } from '../contexts/AuthContext';
import { useCrmData } from '../contexts/CrmDataContext';
import { api } from '../services/api';
import { stageToContactEtapa } from '../utils/crmStage';
import LeadResults from './leads/LeadResults';
import { DEFAULT_FORM, buildQueries, leadPhone, type LeadFilters, type LeadForm, type LeadRow } from './leads/types';
import { useLeadSearch } from './leads/useLeadSearch';

type Term = { term: string; total: number };
type Stage = { stageKey: string; titulo: string; pos: number };

const readStored = <T,>(key: string, fallback: T): T => {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
};

const store = (key: string, value: unknown) => {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* armazenamento cheio ou bloqueado: a tela continua funcionando */
  }
};

const Scraping = () => {
  const { user, can } = useAuth();
  const { refreshCrmData, pipelines, activePipelineId } = useCrmData();
  const formKey = `leadForm:${user?.id}`;
  const rowsKey = `leadRows:${user?.id}`;

  const [form, setForm] = useState<LeadForm>(() => {
    const saved = readStored<Partial<LeadForm>>(formKey, {});
    return { ...DEFAULT_FORM, ...saved, filters: { ...DEFAULT_FORM.filters, ...saved.filters } };
  });
  // Os resultados ficam na tela mesmo saindo da página: o que já foi trazido não volta numa nova busca.
  const [rows, setRows] = useState<LeadRow[]>(() => readStored<LeadRow[]>(rowsKey, []));
  const [history, setHistory] = useState<Term[]>([]);
  const [forgetOpen, setForgetOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState('');
  const [saveError, setSaveError] = useState('');
  const [chosenPipeline, setChosenPipeline] = useState('');
  const [stages, setStages] = useState<Stage[]>([]);
  const [stageKey, setStageKey] = useState('');

  useEffect(() => store(formKey, form), [formKey, form]);
  useEffect(() => store(rowsKey, rows), [rowsKey, rows]);

  const addRows = useCallback((batch: LeadRow[]) => {
    setRows((prev) => {
      const ids = new Set(batch.map((r) => r.id));
      // Novos primeiro.
      return [...batch, ...prev.filter((r) => !ids.has(r.id))].slice(0, 500);
    });
  }, []);
  const { run, stop, running, progress, message, attention, error } = useLeadSearch(addRows);

  const loadHistory = useCallback(async () => {
    try {
      const data = await api.get<{ terms: Term[] }>('/scraping/maps/history');
      setHistory(data.terms ?? []);
    } catch {
      /* o histórico é só um atalho */
    }
  }, []);

  useEffect(() => {
    if (!running) void loadHistory();
  }, [running, loadHistory]);

  const pipelineId =
    chosenPipeline || activePipelineId || pipelines.find((p) => p.isDefault)?.id || pipelines[0]?.id || '';

  useEffect(() => {
    if (!pipelineId) return undefined;
    let cancelled = false;
    api
      .get<Stage[]>(`/crm/pipelines/${pipelineId}/stages`)
      .then((list) => {
        if (cancelled) return;
        const sorted = [...list].sort((a, b) => a.pos - b.pos);
        setStages(sorted);
        setStageKey((current) => (sorted.some((s) => s.stageKey === current) ? current : sorted[0]?.stageKey ?? ''));
      })
      .catch(() => {
        if (!cancelled) setStages([]);
      });
    return () => {
      cancelled = true;
    };
  }, [pipelineId]);

  const setFilter = <K extends keyof LeadFilters>(key: K, value: LeadFilters[K]) =>
    setForm((prev) => ({ ...prev, filters: { ...prev.filters, [key]: value } }));

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setSaveMessage('');
    setSaveError('');
    void run(form);
  };

  const save = async (targets: LeadRow[]) => {
    const stage = stages.find((s) => s.stageKey === stageKey);
    if (!stage || saving) return;
    setSaving(true);
    setSaveMessage('');
    setSaveError('');
    try {
      const etapa = stageToContactEtapa(stage.stageKey, stage.titulo);
      const data = await api.post<{ saved: number; skipped: number; items: { contactId: number; nome: string }[] }>(
        '/crm/contacts/bulk-import',
        {
          pipelineId,
          stageKey: stage.stageKey,
          etapa,
          items: targets.map((lead) => ({
            nome: lead.nome.trim(),
            telefone: leadPhone(lead),
            site: lead.site.trim(),
            etapa,
            ultimaInteracao: 'Google Maps',
          })),
        }
      );
      const created = new Map((data.items ?? []).map((item) => [item.nome, String(item.contactId)]));
      const ids = new Set(targets.map((t) => t.id));
      setRows((prev) =>
        prev.map((row) => {
          if (!ids.has(row.id)) return row;
          const contactId = created.get(row.nome.trim());
          return { ...row, saved: contactId ? { status: 'saved', contactId } : { status: 'duplicate' } };
        })
      );
      setSaveMessage(
        `${data.saved} ${data.saved === 1 ? 'contato salvo' : 'contatos salvos'} em “${stage.titulo}”.` +
          (data.skipped ? ` ${data.skipped} já existia(m).` : '')
      );
      await refreshCrmData();
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Não foi possível salvar os contatos.');
    } finally {
      setSaving(false);
    }
  };

  const forgetHistory = async () => {
    setForgetOpen(false);
    try {
      await api.delete('/scraping/maps/history');
      await loadHistory();
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Não foi possível limpar o histórico.');
    }
  };

  const queries = buildQueries(form.segment, form.places);
  const percent = progress ? Math.min(100, Math.round((progress.found / form.quantity) * 100)) : 0;
  const failure = error || saveError;
  const notice = saveMessage || message;
  const warn = !saveMessage && attention;

  return (
    <CrmLayout>
      <div className="crm-page-header">
        <div>
          <h1 className="crm-page-title">Buscar leads</h1>
          <div className="crm-page-sub">Empresas do Google Maps que ainda não estão no seu CRM.</div>
        </div>
      </div>

      <form className="crm-card lead-search" onSubmit={submit}>
        <div className="lead-search-main">
          <div className="crm-field">
            <label htmlFor="lead_segment">O que você procura</label>
            <input
              id="lead_segment"
              type="text"
              required
              placeholder="Ex.: dentistas, academias, pet shop"
              value={form.segment}
              onChange={(e) => setForm({ ...form, segment: e.target.value })}
              disabled={running}
            />
          </div>
          <div className="crm-field">
            <label htmlFor="lead_places">Onde</label>
            <input
              id="lead_places"
              type="text"
              placeholder="Ex.: Batel Curitiba, Centro de Marília"
              aria-describedby="lead_places_hint"
              value={form.places}
              onChange={(e) => setForm({ ...form, places: e.target.value })}
              disabled={running}
            />
          </div>
          <div className="crm-field">
            <label htmlFor="lead_quantity">Quantidade</label>
            <select
              id="lead_quantity"
              value={form.quantity}
              onChange={(e) => setForm({ ...form, quantity: Number(e.target.value) })}
              disabled={running}
            >
              {[10, 20, 40, 60].map((n) => (
                <option key={n} value={n}>
                  {n} leads
                </option>
              ))}
            </select>
          </div>
          {running ? (
            <button type="button" className="crm-btn-secondary lead-run" onClick={stop}>
              <i className="ti ti-player-stop" aria-hidden="true" />
              Parar
            </button>
          ) : (
            <button type="submit" className="crm-btn-primary lead-run">
              <i className="ti ti-search" aria-hidden="true" />
              Buscar
            </button>
          )}
        </div>
        <div className="lead-hint" id="lead_places_hint">
          Separe vários bairros ou cidades por vírgula: cada um é uma busca e traz empresas diferentes.
          {queries.length > 1 ? ` ${queries.length} buscas.` : ''}
        </div>

        <div className="lead-filters">
          <label>
            <span>Telefone</span>
            <select
              className="lead-select"
              value={form.filters.phone}
              onChange={(e) => setFilter('phone', e.target.value as LeadFilters['phone'])}
              disabled={running}
            >
              <option value="any">Tanto faz</option>
              <option value="with">Com telefone</option>
              <option value="mobile">Só celular (WhatsApp provável)</option>
            </select>
          </label>
          <label>
            <span>Site</span>
            <select
              className="lead-select"
              value={form.filters.website}
              onChange={(e) => setFilter('website', e.target.value as LeadFilters['website'])}
              disabled={running}
            >
              <option value="any">Tanto faz</option>
              <option value="without">Sem site próprio</option>
              <option value="with">Com site próprio</option>
            </select>
          </label>
          <label>
            <span>Nota mínima</span>
            <select
              className="lead-select"
              value={form.filters.minRating}
              onChange={(e) => setFilter('minRating', Number(e.target.value))}
              disabled={running}
            >
              <option value={0}>Qualquer</option>
              <option value={4}>4,0 ou mais</option>
              <option value={4.5}>4,5 ou mais</option>
              <option value={4.8}>4,8 ou mais</option>
            </select>
          </label>
          <label>
            <span>Avaliações</span>
            <select
              className="lead-select"
              value={form.filters.minReviews}
              onChange={(e) => setFilter('minReviews', Number(e.target.value))}
              disabled={running}
            >
              <option value={0}>Qualquer</option>
              <option value={10}>10 ou mais</option>
              <option value={50}>50 ou mais</option>
              <option value={200}>200 ou mais</option>
            </select>
          </label>
        </div>

        {progress ? (
          <div className="lead-progress" role="status">
            <div className="lead-progress-text">
              <span>
                <i className="ti ti-loader-2 lead-spin" aria-hidden="true" />
                {progress.queued ? 'Na fila do serviço de busca…' : `Buscando: ${progress.place}`}
                {progress.steps > 1 ? ` (${progress.step} de ${progress.steps})` : ''}
              </span>
              <span>
                {progress.found} de {form.quantity}
                {progress.scanned ? ` · ${progress.scanned} analisadas` : ''}
              </span>
            </div>
            <div className="lead-progress-bar" aria-hidden="true">
              <span style={{ width: `${Math.max(percent, 4)}%` }} />
            </div>
          </div>
        ) : null}

        {failure ? (
          <div className="integration-hint scrape-status scrape-status-error" role="alert">
            <i className="ti ti-alert-circle" aria-hidden="true" />
            <span>{failure}</span>
          </div>
        ) : null}
        {notice && !failure && !running ? (
          <div className={`integration-hint scrape-status scrape-status-${warn ? 'warn' : 'ok'}`} role="status">
            <i className={`ti ${warn ? 'ti-alert-circle' : 'ti-check'}`} aria-hidden="true" />
            <span>{notice}</span>
          </div>
        ) : null}
      </form>

      {history.length > 0 ? (
        <div className="lead-history">
          <span>Já pesquisado:</span>
          {history.slice(0, 8).map((item) => (
            <button
              key={item.term}
              type="button"
              className="lead-chip"
              disabled={running}
              title={`${item.total ? `${item.total} empresa(s) trazida(s). ` : ''}Clique para pesquisar de novo.`}
              onClick={() => setForm((prev) => ({ ...prev, segment: item.term, places: '' }))}
            >
              {item.term}
              {item.total ? <small>{item.total}</small> : null}
            </button>
          ))}
          <button type="button" className="crm-card-action lead-forget" onClick={() => setForgetOpen(true)} disabled={running}>
            Esquecer histórico
          </button>
        </div>
      ) : null}

      <LeadResults
        rows={rows}
        searching={running}
        saving={saving}
        canChat={can('whatsapp.access')}
        pipelines={pipelines.map((p) => ({ id: p.id, label: p.nome }))}
        stages={stages.map((s) => ({ id: s.stageKey, label: s.titulo }))}
        pipelineId={pipelineId}
        stageKey={stageKey}
        onPipeline={setChosenPipeline}
        onStage={setStageKey}
        onSave={save}
        onClear={() => setRows([])}
      />

      <Modal
        open={forgetOpen}
        title="Esquecer o histórico de buscas?"
        description="As empresas já trazidas voltam a poder aparecer. Quem já está em Contatos ou no WhatsApp continua de fora."
        onClose={() => setForgetOpen(false)}
      >
        <div className="crm-form-actions">
          <button type="button" className="crm-btn-secondary" onClick={() => setForgetOpen(false)}>
            Cancelar
          </button>
          <button type="button" className="crm-btn-primary" style={{ marginLeft: 'auto' }} onClick={() => void forgetHistory()}>
            Esquecer histórico
          </button>
        </div>
      </Modal>
    </CrmLayout>
  );
};

export default Scraping;
