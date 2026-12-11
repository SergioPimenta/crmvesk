import type { Deal, PipelineStage } from '../contexts/CrmDataContext';

export function isClosedStage(stage: PipelineStage): boolean {
  const key = stage.stageKey.toLowerCase();
  const title = stage.titulo.toLowerCase().trim();
  return key === 'fechado' || key === 'closed' || title === 'fechado' || title === 'closed';
}

export function isDealClosed(deal: Deal, stages: PipelineStage[]): boolean {
  const stage = stages.find((s) => s.stageKey === deal.stageKey);
  if (stage) return isClosedStage(stage);
  const key = deal.stageKey.toLowerCase();
  return key === 'fechado' || key === 'closed';
}

/** Etapa visível no kanban — negócios com stageKey órfão vão para a primeira etapa aberta. */
export function resolveDealStageKey(deal: Deal, stages: PipelineStage[]): string {
  if (stages.some((s) => s.stageKey === deal.stageKey)) {
    return deal.stageKey;
  }
  const firstOpen = stages.find((s) => !isClosedStage(s));
  return firstOpen?.stageKey ?? stages[0]?.stageKey ?? deal.stageKey;
}

export function groupDealsByStage(deals: Deal[], stages: PipelineStage[]): Map<string, Deal[]> {
  const grouped = new Map<string, Deal[]>();
  for (const stage of stages) {
    grouped.set(stage.stageKey, []);
  }
  for (const deal of deals) {
    const key = resolveDealStageKey(deal, stages);
    if (!grouped.has(key)) {
      grouped.set(key, []);
    }
    grouped.get(key)!.push(deal);
  }
  return grouped;
}

export function countOpenDeals(deals: Deal[], stages: PipelineStage[]): number {
  return deals.filter((d) => !isDealClosed(d, stages)).length;
}

export function countClosedDeals(deals: Deal[], stages: PipelineStage[]): number {
  return deals.filter((d) => isDealClosed(d, stages)).length;
}

/** Lê o valor digitado no negócio ("R$45k", "R$ 1.500,00", "2,5 mil", "45000") como número em reais. */
export function parseDealValue(raw?: string): number {
  if (!raw) return 0;
  const text = raw.toLowerCase().trim();
  const multiplier = /\d\s*(k|mil)\b/.test(text) ? 1000 : /\d\s*(m|mi|milh)/.test(text) ? 1_000_000 : 1;
  let digits = text.replace(/[^\d.,]/g, '');
  if (!digits) return 0;
  if (digits.includes(',')) {
    digits = digits.replace(/\./g, '').replace(',', '.');
  } else if (/^\d{1,3}(\.\d{3})+$/.test(digits)) {
    digits = digits.replace(/\./g, '');
  }
  const value = Number.parseFloat(digits);
  return Number.isFinite(value) ? value * multiplier : 0;
}

const brl = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 });
const brlCompact = new Intl.NumberFormat('pt-BR', {
  style: 'currency',
  currency: 'BRL',
  notation: 'compact',
  maximumFractionDigits: 1,
});

export function formatBRL(value: number, { compact = false } = {}): string {
  return (compact && value >= 10_000 ? brlCompact : brl).format(value);
}

// Progressão do funil: do frio (entrada) ao quente (proposta); fechado ganha o jade de "concluído".
const STAGE_PALETTE = ['#6fa8f5', '#9d8cf2', '#e6b04a', '#ee8a62', '#d77ab8', '#58c4dc'];
const CLOSED_STAGE_COLOR = '#3cc9a6';

function isNeutralColor(hex?: string): boolean {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex?.trim() ?? '');
  if (!m) return true;
  const n = Number.parseInt(m[1], 16);
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  return Math.max(r, g, b) - Math.min(r, g, b) < 28;
}

/** Cor para exibir a etapa: a escolhida pelo usuário ou, se ficou no cinza padrão, uma cor pela posição no funil. */
export function stageDisplayColor(stage: { stageKey: string; titulo: string; cor?: string }, index: number): string {
  if (!isNeutralColor(stage.cor)) return stage.cor as string;
  const closed = isClosedStage({ stageKey: stage.stageKey, titulo: stage.titulo } as PipelineStage);
  return closed ? CLOSED_STAGE_COLOR : STAGE_PALETTE[index % STAGE_PALETTE.length];
}

export function withDisplayColors<T extends { stageKey: string; titulo: string; cor?: string }>(stages: T[]): T[] {
  return stages.map((s, i) => ({ ...s, cor: stageDisplayColor(s, i) }));
}
