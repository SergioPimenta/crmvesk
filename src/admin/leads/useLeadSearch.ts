import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../../services/api';
import { buildQueries, toServerFilters, type Lead, type LeadForm, type LeadRow } from './types';

type StartResponse = {
  mode?: 'async' | 'sync';
  jobId?: string;
  status?: string;
  results?: Lead[];
  stats?: { filtered?: number };
};

type JobStatus = {
  status: 'running' | 'done' | 'error';
  queued?: boolean;
  found?: number;
  stats?: { scanned?: number; filtered?: number };
  results?: Lead[];
  message?: string;
};

type Skipped = { seen: number; contact: number; whatsapp: number; batch: number; filtered: number };
/** Empresas devolvidas pelo coletor e quantas ele mesmo descartou pelos filtros. */
type Collected = { results: Lead[]; filtered: number };

export type Progress = {
  place: string;
  step: number;
  steps: number;
  found: number;
  scanned: number;
  queued: boolean;
};

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const POLL_MS = 2000;
const MAX_POLLS = 180;

const leadId = (lead: Lead, index: number) =>
  lead.mapsId || `${lead.nome}|${lead.telefoneRaw ?? lead.telefone}|${index}`;

function summary(found: number, wanted: number, skipped: Skipped, stopped: boolean) {
  const removed = [
    skipped.filtered ? `${skipped.filtered} fora dos filtros` : '',
    skipped.seen ? `${skipped.seen} de buscas anteriores` : '',
    skipped.contact ? `${skipped.contact} já em Contatos` : '',
    skipped.whatsapp ? `${skipped.whatsapp} já com conversa no WhatsApp` : '',
  ].filter(Boolean);
  const head = found === 0 ? 'Nenhuma empresa nova' : `${found} ${found === 1 ? 'empresa nova' : 'empresas novas'}`;
  const short = !stopped && found < wanted ? ' Para achar mais, adicione bairros em "Onde" ou afrouxe os filtros.' : '';
  return `${head}${stopped ? ' (busca interrompida)' : ''}.${removed.length ? ` Puladas: ${removed.join(', ')}.` : ''}${short}`;
}

/**
 * Executa a busca (uma por cidade/bairro), tira o que o CRM já tem e acumula os resultados em `onBatch`.
 * O que já chegou nunca se perde: interromper também aproveita o que o coletor tinha encontrado.
 */
export function useLeadSearch(onBatch: (rows: LeadRow[]) => void) {
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [message, setMessage] = useState('');
  const [attention, setAttention] = useState(false);
  const [error, setError] = useState('');
  const stopRef = useRef(false);
  const aliveRef = useRef(true);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  const stop = useCallback(() => {
    stopRef.current = true;
  }, []);

  const collect = async (
    query: string,
    limit: number,
    filters: ReturnType<typeof toServerFilters>,
    base: Pick<Progress, 'place' | 'step' | 'steps'>,
    already: number
  ): Promise<Collected> => {
    setProgress({ ...base, found: already, scanned: 0, queued: false });
    const started = await api.post<StartResponse>('/scraping/maps/start', { query, limit, filters });
    if (started.mode === 'sync' || started.status === 'done') {
      return { results: started.results ?? [], filtered: started.stats?.filtered ?? 0 };
    }
    if (!started.jobId) throw new Error('Não foi possível iniciar a busca.');

    let partial: Lead[] = [];
    let filtered = 0;
    let failures = 0;
    for (let attempt = 0; attempt < MAX_POLLS; attempt += 1) {
      await sleep(POLL_MS);
      if (stopRef.current || !aliveRef.current) {
        void api.post(`/scraping/maps/cancel/${started.jobId}`, {}).catch(() => {});
        return { results: partial, filtered };
      }
      let job: JobStatus;
      try {
        job = await api.get<JobStatus>(`/scraping/maps/status/${started.jobId}`);
        failures = 0;
      } catch (err) {
        // Uma falha de rede isolada não derruba a busca.
        failures += 1;
        if (failures < 4) continue;
        if (partial.length) return { results: partial, filtered };
        throw err;
      }
      if (job.status === 'error') {
        if (partial.length) return { results: partial, filtered };
        throw new Error(job.message || 'Erro ao executar a busca');
      }
      filtered = job.stats?.filtered ?? filtered;
      if (job.status === 'done') return { results: job.results ?? [], filtered };
      partial = job.results ?? partial;
      setProgress({
        ...base,
        found: already + (job.found ?? 0),
        scanned: job.stats?.scanned ?? 0,
        queued: Boolean(job.queued),
      });
    }
    if (partial.length) return { results: partial, filtered };
    throw new Error('A busca passou do tempo limite. Tente uma quantidade menor.');
  };

  const run = async (form: LeadForm) => {
    const queries = buildQueries(form.segment, form.places);
    if (!queries.length || running) return;

    stopRef.current = false;
    setRunning(true);
    setError('');
    setMessage('');
    setAttention(false);

    const filters = toServerFilters(form.filters);
    const skipped: Skipped = { seen: 0, contact: 0, whatsapp: 0, batch: 0, filtered: 0 };
    let found = 0;
    let outdated = false;

    try {
      for (let index = 0; index < queries.length && found < form.quantity && !stopRef.current; index += 1) {
        const query = queries[index];
        const wanted = form.quantity - found;
        const collected = await collect(query, wanted, filters, { place: query, step: index + 1, steps: queries.length }, found);
        if (!aliveRef.current) return;
        skipped.filtered += collected.filtered;
        if (!collected.results.length) continue;

        const data = await api.post<{ results: Lead[]; skipped?: Skipped; outdatedScraper?: boolean }>('/scraping/maps/dedupe', {
          query,
          results: collected.results,
          limit: wanted,
          filters,
        });
        for (const key of Object.keys(skipped) as (keyof Skipped)[]) skipped[key] += data.skipped?.[key] ?? 0;
        const rows = (data.results ?? []).map((lead, i) => ({ ...lead, id: leadId(lead, found + i), termo: query }));
        found += rows.length;
        outdated ||= Boolean(data.outdatedScraper);
        onBatch(rows);
      }
      const warning = outdated
        ? ' Atenção: o serviço de busca no Render está desatualizado. Até atualizar, os filtros de site, nota e avaliações não funcionam: deixe os três sem restrição.'
        : '';
      setAttention(outdated || found === 0);
      setMessage(summary(found, form.quantity, skipped, stopRef.current) + warning);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao executar a busca');
    } finally {
      setRunning(false);
      setProgress(null);
    }
  };

  return { run, stop, running, progress, message, attention, error };
}
