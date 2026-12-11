import { useEffect, useState } from 'react';
import { useCrmData } from '../../contexts/CrmDataContext';
import { api } from '../../services/api';
import { stageDisplayColor } from '../../utils/pipelineDeals';

type StageInfo = {
  dealId: number;
  pipelineId: number;
  stageKey: string;
  stages: { stageKey: string; titulo: string; cor?: string }[];
};

type Props = {
  contactId: string;
};

/**
 * Régua do funil na conversa: mostra todas as etapas do negócio do contato e move o card no kanban
 * com um clique. A primeira etapa (entrada) só aparece como ponto de partida — não dá para voltar a ela.
 * Contato sem negócio no funil: não mostra nada.
 */
const ChatFunnelStepper = ({ contactId }: Props) => {
  const { refreshCrmData } = useCrmData();
  const [info, setInfo] = useState<StageInfo | null>(null);
  const [saving, setSaving] = useState<string | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    setInfo(null);
    setError('');
    api
      .get<StageInfo>(`/crm/contacts/${contactId}/stage`)
      .then((data) => {
        if (!cancelled) setInfo(data);
      })
      .catch(() => {
        if (!cancelled) setInfo(null);
      });
    return () => {
      cancelled = true;
    };
  }, [contactId]);

  if (!info || info.stages.length === 0) return null;

  const currentIndex = info.stages.findIndex((s) => s.stageKey === info.stageKey);

  const change = async (stageKey: string) => {
    if (stageKey === info.stageKey || saving) return;
    setSaving(stageKey);
    setError('');
    try {
      const data = await api.put<StageInfo>(`/crm/contacts/${contactId}/stage`, { stageKey });
      setInfo((prev) => ({ ...data, stages: prev?.stages ?? data.stages }));
      await refreshCrmData();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Não foi possível mover o negócio.');
    } finally {
      setSaving(null);
    }
  };

  return (
    <div className="wa-funnel" role="group" aria-label="Etapa do negócio no funil">
      <span className="wa-funnel-label">{error ? <span className="wa-funnel-error">{error}</span> : 'Funil'}</span>
      <ol className="wa-funnel-steps">
        {info.stages.map((s, i) => {
          const state = i < currentIndex ? 'done' : i === currentIndex ? 'current' : 'next';
          const locked = i === 0 && state !== 'current';
          return (
            <li key={s.stageKey} className={`wa-funnel-step is-${state}`} style={{ ['--stage' as string]: stageDisplayColor(s, i) }}>
              <button
                type="button"
                disabled={locked || Boolean(saving)}
                aria-current={state === 'current' ? 'step' : undefined}
                title={state === 'current' ? `Etapa atual: ${s.titulo}` : locked ? s.titulo : `Mover para ${s.titulo}`}
                onClick={() => void change(s.stageKey)}
              >
                <span className="wa-funnel-dot" aria-hidden="true">
                  {saving === s.stageKey ? <i className="ti ti-loader-2 wa-spin" /> : state === 'done' ? <i className="ti ti-check" /> : null}
                </span>
                <span className="wa-funnel-name">{s.titulo}</span>
              </button>
            </li>
          );
        })}
      </ol>
    </div>
  );
};

export default ChatFunnelStepper;
