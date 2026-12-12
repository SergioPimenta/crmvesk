export type SiteType = 'site' | 'whatsapp' | 'social' | '';

export type Lead = {
  nome: string;
  telefone: string;
  telefoneRaw?: string;
  site: string;
  siteType?: SiteType;
  /** A lista do Google não informou o site e a ficha não pôde ser aberta. */
  siteUnverified?: boolean;
  endereco?: string;
  categoria?: string;
  rating?: number | null;
  avaliacoes?: number | null;
  mapsUrl?: string;
  mapsId?: string;
};

export type SavedState = { contactId?: string; status: 'saved' | 'duplicate' };

/** Lead guardado na tela: identificador estável e o que já foi feito com ele. */
export type LeadRow = Lead & { id: string; termo: string; saved?: SavedState };

export type LeadFilters = {
  phone: 'any' | 'with' | 'mobile';
  website: 'any' | 'with' | 'without';
  minRating: number;
  minReviews: number;
};

export type LeadForm = {
  segment: string;
  places: string;
  quantity: number;
  filters: LeadFilters;
};

export const DEFAULT_FORM: LeadForm = {
  segment: '',
  places: '',
  quantity: 20,
  filters: { phone: 'with', website: 'any', minRating: 0, minReviews: 0 },
};

export const leadPhone = (lead: Lead) => (lead.telefone && lead.telefone !== '—' ? lead.telefone : '');

export const isMobileLead = (lead: Lead) => {
  const digits = (lead.telefoneRaw || lead.telefone || '').replace(/\D/g, '');
  return digits.length === 11 && digits[2] === '9';
};

/** Uma busca por cidade/bairro informado; sem nenhum, o segmento sozinho. */
export function buildQueries(segment: string, places: string): string[] {
  const what = segment.trim();
  if (!what) return [];
  const list = [...new Set(places.split(/[,;\n]/).map((p) => p.trim()).filter(Boolean))];
  return list.length ? list.map((place) => `${what} em ${place}`) : [what];
}

export function toServerFilters(filters: LeadFilters) {
  return {
    onlyWithPhone: filters.phone !== 'any',
    onlyMobile: filters.phone === 'mobile',
    website: filters.website,
    minRating: filters.minRating,
    minReviews: filters.minReviews,
  };
}

const CSV_COLUMNS: [string, (l: LeadRow) => string | number][] = [
  ['Nome', (l) => l.nome],
  ['Categoria', (l) => l.categoria ?? ''],
  ['Telefone', (l) => leadPhone(l)],
  ['Site ou rede social', (l) => l.site],
  ['Endereço', (l) => l.endereco ?? ''],
  ['Nota', (l) => (l.rating ? String(l.rating).replace('.', ',') : '')],
  ['Avaliações', (l) => l.avaliacoes ?? ''],
  ['Google Maps', (l) => l.mapsUrl ?? ''],
  ['Busca', (l) => l.termo],
];

/** CSV com ponto e vírgula e BOM, que o Excel em português abre direito. */
export function toCsv(rows: LeadRow[]): string {
  const cell = (value: string | number) => {
    let text = String(value);
    // Texto começando com =, +, - ou @ viraria fórmula na planilha.
    if (/^[=+\-@]/.test(text)) text = `'${text}`;
    return `"${text.replace(/"/g, '""')}"`;
  };
  const lines = [
    CSV_COLUMNS.map(([title]) => cell(title)).join(';'),
    ...rows.map((row) => CSV_COLUMNS.map(([, get]) => cell(get(row))).join(';')),
  ];
  return `\uFEFF${lines.join('\r\n')}`;
}
