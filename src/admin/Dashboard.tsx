import { useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import CrmLayout from '../components/crm/CrmLayout';
import { useAuth } from '../contexts/AuthContext';
import { isEmailUnread, useCrmData } from '../contexts/CrmDataContext';
import {
  formatBRL,
  groupDealsByStage,
  isDealClosed,
  parseDealValue,
  withDisplayColors,
} from '../utils/pipelineDeals';
import ActivityDetails from './agenda/ActivityDetails';
import { TYPE_META } from './agenda/activityStyle';
import { activitySpan, formatWhen, isOverdue, spanOnDay, startOfDay } from './agenda/dateUtils';

const formatDate = () =>
  new Intl.DateTimeFormat('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' }).format(new Date());

const greeting = () => {
  const h = new Date().getHours();
  if (h < 12) return 'Bom dia';
  if (h < 18) return 'Boa tarde';
  return 'Boa noite';
};

const firstName = (name?: string) => (name ? name.trim().split(/\s+/)[0] : 'usuário');

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

const initialsOf = (name: string) =>
  name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase())
    .join('');

type Tone = 'hot' | 'warn' | 'danger' | 'calm';

type FocusTile = {
  key: string;
  icon: string;
  value: number;
  label: string;
  hint: string;
  tone: Tone;
  to: string;
};

const Dashboard = () => {
  const { user, can } = useAuth();
  const {
    contacts,
    companies,
    deals,
    activities,
    emails,
    pipelines,
    stages,
    activePipelineId,
    setActivePipelineId,
    getCompanyName,
    whatsappUnread,
  } = useCrmData();
  const navigate = useNavigate();
  const now = new Date();

  // Agenda em números reais: atrasadas e de hoje (só pendentes). A lista mostra primeiro o que já passou da hora.
  const agenda = useMemo(() => {
    const today = startOfDay(new Date());
    const pending = activities.filter((a) => a.status === 'Pendente');
    const overdue = pending.filter((a) => isOverdue(a));
    const overdueIds = new Set(overdue.map((a) => a.id));
    const dueToday = pending.filter((a) => {
      const span = activitySpan(a);
      return span && !overdueIds.has(a.id) && spanOnDay(span, today);
    });
    const feed = [...pending].sort((a, b) => {
      const sa = activitySpan(a)?.start.getTime() ?? Infinity;
      const sb = activitySpan(b)?.start.getTime() ?? Infinity;
      return sa - sb;
    });
    return { overdue: overdue.length, today: dueToday.length, feed: feed.slice(0, 5), pending: pending.length, overdueIds };
  }, [activities]);

  const activePipeline = useMemo(
    () => pipelines.find((p) => p.id === activePipelineId) ?? pipelines[0] ?? null,
    [pipelines, activePipelineId]
  );
  const pipelineId = activePipelineId ?? activePipeline?.id;

  const stagesForActive = useMemo(
    () =>
      withDisplayColors(
        stages.filter((s) => s.pipelineId === pipelineId).sort((a, b) => a.pos - b.pos)
      ),
    [stages, pipelineId]
  );

  const dealsForActive = useMemo(
    () => (pipelineId ? deals.filter((d) => d.pipelineId === pipelineId) : deals),
    [deals, pipelineId]
  );

  // Funil em números: quantos negócios e quanto dinheiro em cada etapa, e a conversão geral.
  const funnel = useMemo(() => {
    const byStage = groupDealsByStage(dealsForActive, stagesForActive);
    const rows = stagesForActive.map((stage) => {
      const list = byStage.get(stage.stageKey) ?? [];
      return { stage, count: list.length, value: list.reduce((sum, d) => sum + parseDealValue(d.valor), 0) };
    });
    const open = dealsForActive.filter((d) => !isDealClosed(d, stagesForActive));
    const closed = dealsForActive.length - open.length;
    return {
      rows,
      max: Math.max(1, ...rows.map((r) => r.count)),
      open: open.length,
      closed,
      total: dealsForActive.length,
      openValue: open.reduce((sum, d) => sum + parseDealValue(d.valor), 0),
      conversion: dealsForActive.length > 0 ? Math.round((closed / dealsForActive.length) * 100) : 0,
      hasValues: rows.some((r) => r.value > 0),
    };
  }, [dealsForActive, stagesForActive]);

  const followUps = useMemo(() => contacts.filter((c) => c.precisaFollowUp), [contacts]);
  const contactList = followUps.length > 0 ? followUps : contacts;
  const unreadEmails = useMemo(() => emails.filter((e) => isEmailUnread(e.status)).length, [emails]);

  // "Para agora": só aparece o que faz sentido para quem está logado e o que a conta realmente usa.
  const focus = useMemo(() => {
    const tiles: FocusTile[] = [];
    if (can('whatsapp.access')) {
      tiles.push({
        key: 'whatsapp',
        icon: 'ti-brand-whatsapp',
        value: whatsappUnread,
        label: whatsappUnread === 1 ? 'Mensagem não lida' : 'Mensagens não lidas',
        hint: whatsappUnread > 0 ? 'Responder conversas' : 'Tudo respondido',
        tone: whatsappUnread > 0 ? 'hot' : 'calm',
        to: '/admin/whatsapp',
      });
    }
    const agendaCount = agenda.overdue + agenda.today;
    tiles.push({
      key: 'agenda',
      icon: 'ti-calendar',
      value: agendaCount,
      label: agendaCount === 1 ? 'Tarefa para hoje' : 'Tarefas para hoje',
      hint:
        agenda.overdue > 0
          ? `${plural(agenda.overdue, 'atrasada', 'atrasadas')}`
          : agendaCount > 0
            ? 'Abrir agenda'
            : 'Nada pendente',
      tone: agenda.overdue > 0 ? 'danger' : agendaCount > 0 ? 'hot' : 'calm',
      to: '/admin/agenda',
    });
    tiles.push({
      key: 'followup',
      icon: 'ti-users',
      value: followUps.length,
      label: followUps.length === 1 ? 'Contato para retomar' : 'Contatos para retomar',
      hint: followUps.length > 0 ? 'Fazer follow-up' : 'Nenhum pendente',
      tone: followUps.length > 0 ? 'warn' : 'calm',
      to: '/admin/contatos',
    });
    if (emails.length > 0) {
      tiles.push({
        key: 'emails',
        icon: 'ti-mail',
        value: unreadEmails,
        label: unreadEmails === 1 ? 'E-mail não lido' : 'E-mails não lidos',
        hint: unreadEmails > 0 ? 'Ler e responder' : 'Caixa em dia',
        tone: unreadEmails > 0 ? 'warn' : 'calm',
        to: '/admin/emails',
      });
    }
    return tiles;
  }, [can, whatsappUnread, agenda.overdue, agenda.today, followUps.length, emails.length, unreadEmails]);

  const subtitle = (() => {
    const parts = [
      agenda.overdue ? plural(agenda.overdue, 'tarefa atrasada', 'tarefas atrasadas') : null,
      agenda.today ? `${agenda.today} para hoje` : null,
    ].filter(Boolean);
    return parts.length > 0 ? parts.join(' · ') : 'nenhuma tarefa pendente para hoje';
  })();

  const goPipeline = () => navigate('/admin/pipeline');

  return (
    <CrmLayout>
      <div className="crm-page-header">
        <div>
          <h1 className="crm-page-title">
            {greeting()}, {firstName(user?.name)}
          </h1>
          <div className="crm-page-sub">
            <span className="dash-date">{formatDate()}</span> · {subtitle}
          </div>
        </div>
        <div className="crm-page-actions">
          <button type="button" className="crm-btn-primary" onClick={() => navigate('/admin/pipeline?newDeal=1')}>
            <i className="ti ti-plus" style={{ fontSize: 14 }} aria-hidden="true" />
            Novo negócio
          </button>
        </div>
      </div>

      <div className="dash-focus">
        {focus.map((tile) => (
          <button
            key={tile.key}
            type="button"
            className={`dash-tile dash-tone-${tile.tone}`}
            onClick={() => navigate(tile.to)}
          >
            <span className="dash-tile-icon">
              <i className={`ti ${tile.icon}`} aria-hidden="true" />
            </span>
            <span className="dash-tile-body">
              <span className="dash-tile-value">{tile.value}</span>
              <span className="dash-tile-label">{tile.label}</span>
              <span className="dash-tile-hint">
                {tile.tone === 'calm' ? <i className="ti ti-circle-check" aria-hidden="true" /> : null}
                {tile.hint}
              </span>
            </span>
            <i className="ti ti-chevron-right dash-tile-go" aria-hidden="true" />
          </button>
        ))}
      </div>

      <div className="crm-card dash-funnel">
        <div className="crm-card-header">
          <i className="ti ti-layout-kanban" style={{ color: 'var(--vesk-accent)', fontSize: 17 }} aria-hidden="true" />
          <div className="crm-card-title">Funil de vendas</div>
          {pipelines.length > 1 ? (
            <select
              className="crm-btn-secondary dashboard-pipeline-select"
              value={pipelineId ?? ''}
              onChange={(e) => setActivePipelineId(e.target.value || null)}
              aria-label="Selecionar funil"
            >
              {pipelines.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.nome}
                </option>
              ))}
            </select>
          ) : null}
          <button type="button" className="crm-card-action" onClick={goPipeline}>
            Abrir funil
          </button>
        </div>

        {pipelines.length === 0 ? (
          <div className="kanban-empty">
            Nenhum funil ainda.{' '}
            <button type="button" className="crm-card-action" onClick={goPipeline}>
              Criar funil
            </button>
          </div>
        ) : stagesForActive.length === 0 ? (
          <div className="kanban-empty">
            Este funil ainda não tem etapas.{' '}
            <button type="button" className="crm-card-action" onClick={goPipeline}>
              Configurar etapas
            </button>
          </div>
        ) : (
          <>
            <div className="dash-stats">
              <div className="dash-stat">
                <span className="dash-stat-value">{funnel.open}</span>
                <span className="dash-stat-label">Em aberto</span>
              </div>
              {funnel.hasValues ? (
                <div className="dash-stat">
                  <span className="dash-stat-value">{formatBRL(funnel.openValue, { compact: true })}</span>
                  <span className="dash-stat-label">Em negociação</span>
                </div>
              ) : null}
              <div className="dash-stat">
                <span className="dash-stat-value">{funnel.closed}</span>
                <span className="dash-stat-label">Fechados</span>
              </div>
              <div className="dash-stat">
                <span className="dash-stat-value">{funnel.conversion}%</span>
                <span className="dash-stat-label">Conversão</span>
              </div>
            </div>

            {funnel.total === 0 ? (
              <div className="kanban-empty">
                Sem negócios neste funil.{' '}
                <button
                  type="button"
                  className="crm-card-action"
                  onClick={() => navigate('/admin/pipeline?newDeal=1')}
                >
                  Novo negócio
                </button>
              </div>
            ) : (
              <div className="dash-stages">
                {funnel.rows.map(({ stage, count, value }) => (
                  <button
                    key={stage.stageKey}
                    type="button"
                    className="dash-stage"
                    onClick={goPipeline}
                    title={`${stage.titulo}: ${plural(count, 'negócio', 'negócios')}`}
                  >
                    <span className="dash-stage-name">
                      <span className="pipeline-dot" style={{ background: stage.cor }} />
                      {stage.titulo}
                    </span>
                    <span className="dash-stage-bar" aria-hidden="true">
                      <span
                        style={{
                          width: count > 0 ? `${Math.max(3, Math.round((count / funnel.max) * 100))}%` : 0,
                          background: stage.cor,
                        }}
                      />
                    </span>
                    <span className="dash-stage-count">{count}</span>
                    {funnel.hasValues ? (
                      <span className="dash-stage-value">{value > 0 ? formatBRL(value, { compact: true }) : '—'}</span>
                    ) : null}
                  </button>
                ))}
              </div>
            )}
          </>
        )}
      </div>

      <div className="dash-two">
        <div className="crm-card">
          <div className="crm-card-header">
            <i className="ti ti-calendar" style={{ color: 'var(--vesk-accent)', fontSize: 17 }} aria-hidden="true" />
            <div className="crm-card-title">Próximas tarefas</div>
            <button type="button" className="crm-card-action" onClick={() => navigate('/admin/agenda')}>
              {agenda.pending > agenda.feed.length ? `Ver as ${agenda.pending}` : 'Abrir agenda'}
            </button>
          </div>
          <div className="activity-list" role="list" aria-label="Próximas tarefas">
            {agenda.feed.map((a) => {
              const span = activitySpan(a);
              const late = agenda.overdueIds.has(a.id);
              const meta = TYPE_META[a.tipo] ?? TYPE_META.Tarefa;
              const contactName = contacts.find((c) => c.id === a.contatoId)?.nome;
              return (
                <div key={a.id} className="activity-item" role="listitem">
                  <div
                    className="activity-icon"
                    style={{ background: `color-mix(in srgb, ${meta.color} 14%, transparent)`, color: meta.color }}
                  >
                    <i className={`ti ${meta.icon}`} aria-hidden="true" />
                  </div>
                  <div className="activity-body">
                    <div className="activity-text">
                      <strong>{a.titulo}</strong>
                    </div>
                    <div className={`activity-time${late ? ' is-late' : ''}`}>
                      {span
                        ? `${late ? 'Atrasada · ' : ''}${formatWhen(span.start, span.allDay, now)}`
                        : a.quando || 'Sem data'}
                      {contactName ? ` · ${contactName}` : ''}
                    </div>
                    <ActivityDetails activity={a} contactName={contactName} />
                  </div>
                </div>
              );
            })}
            {agenda.feed.length === 0 ? (
              <div className="kanban-empty">
                Nenhuma tarefa pendente.{' '}
                <button type="button" className="crm-card-action" onClick={() => navigate('/admin/agenda')}>
                  Agendar
                </button>
              </div>
            ) : null}
          </div>
        </div>

        <div className="crm-card">
          <div className="crm-card-header">
            <i className="ti ti-users" style={{ color: 'var(--vesk-accent)', fontSize: 17 }} aria-hidden="true" />
            <div className="crm-card-title">{followUps.length > 0 ? 'Para retomar' : 'Contatos recentes'}</div>
            <button type="button" className="crm-card-action" onClick={() => navigate('/admin/contatos')}>
              {contacts.length > 0 ? `Ver os ${contacts.length}` : 'Abrir contatos'}
            </button>
          </div>
          <div className="dash-people" role="list">
            {contactList.slice(0, 5).map((c) => {
              const company = getCompanyName(c.empresaId);
              const sub = [
                company && company !== '—' && company.trim() !== c.nome.trim() ? company : null,
                c.telefone || c.email || null,
              ]
                .filter(Boolean)
                .join(' · ');
              return (
                <button
                  key={c.id}
                  type="button"
                  className="dash-person"
                  role="listitem"
                  onClick={() => navigate('/admin/contatos')}
                >
                  <span className="contact-av dash-person-av">{initialsOf(c.nome) || '?'}</span>
                  <span className="dash-person-body">
                    <span className="dash-person-name">{c.nome}</span>
                    <span className="dash-person-sub">{sub || 'Sem dados de contato'}</span>
                  </span>
                  <span className="pill-stage">{c.etapa}</span>
                </button>
              );
            })}
            {contacts.length === 0 ? (
              <div className="kanban-empty">
                Nenhum contato ainda.{' '}
                <button type="button" className="crm-card-action" onClick={() => navigate('/admin/contatos')}>
                  Cadastrar
                </button>
              </div>
            ) : null}
          </div>
          {contacts.length > 0 ? (
            <div className="dash-foot">
              {plural(contacts.length, 'contato', 'contatos')} · {plural(companies.length, 'empresa', 'empresas')}
            </div>
          ) : null}
        </div>
      </div>
    </CrmLayout>
  );
};

export default Dashboard;
