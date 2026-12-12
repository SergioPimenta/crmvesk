// Regras de identidade e filtro de leads. Espelham as de scraper/maps_scraper.py.

const WHATSAPP_HOSTS = ['wa.me', 'api.whatsapp.com', 'wa.link', 'whats.link', 'chat.whatsapp.com'];
const SOCIAL_HOSTS = [
  'instagram.com',
  'facebook.com',
  'fb.com',
  'linktr.ee',
  'linktree.com',
  'tiktok.com',
  'youtube.com',
  'linkedin.com',
  'beacons.ai',
  'bio.link',
  'bit.ly',
];

export const MAX_LEADS_PER_SEARCH = 60;

export const digitsOnly = (value) => String(value || '').replace(/\D/g, '');

/** Só dígitos, sem o 55 do país nem o zero de longa distância (0800/0300 ficam). */
export function cleanPhone(phone) {
  let d = digitsOnly(phone);
  if (d.startsWith('0') && !/^0[38]00/.test(d)) d = d.replace(/^0+/, '');
  if ((d.length === 12 || d.length === 13) && d.startsWith('55')) d = d.slice(2);
  return d;
}

/** DDD + 8 últimos dígitos: ignora o 55 e o nono dígito. */
export function phoneKey(phone) {
  const d = cleanPhone(phone);
  return d.length === 10 || d.length === 11 ? d.slice(0, 2) + d.slice(-8) : '';
}

export function isMobilePhone(phone) {
  const d = cleanPhone(phone);
  return d.length === 11 && d[2] === '9';
}

function parseUrl(url) {
  const raw = String(url || '').trim();
  if (!raw) return null;
  try {
    return new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
  } catch {
    return null;
  }
}

const hostOf = (parsed) => parsed.hostname.toLowerCase().replace(/^www\./, '');
const isHost = (host, list) => list.some((h) => host === h || host.endsWith(`.${h}`));

/** 'site' (próprio), 'whatsapp', 'social' ou '' (sem link). */
export function siteType(url) {
  const parsed = parseUrl(url);
  if (!parsed) return '';
  const host = hostOf(parsed);
  if (isHost(host, WHATSAPP_HOSTS)) return 'whatsapp';
  if (isHost(host, SOCIAL_HOSTS)) return 'social';
  return 'site';
}

/** Identidade do link. Em redes sociais e WhatsApp o domínio é de todo mundo: o caminho entra na chave. */
export function siteKey(url) {
  const parsed = parseUrl(url);
  if (!parsed) return '';
  const host = hostOf(parsed);
  if (siteType(url) === 'site' && host !== 'sites.google.com') return host;
  let path = parsed.pathname.replace(/\/+$/, '').toLowerCase();
  if (host === 'api.whatsapp.com') {
    const phone = digitsOnly(parsed.searchParams.get('phone'));
    if (phone) path = `/${phone}`;
  }
  return path ? host + path : '';
}

export function sanitizeFilters(input) {
  const f = input && typeof input === 'object' ? input : {};
  const number = (value, max) => Math.min(Math.max(Number(value) || 0, 0), max);
  return {
    onlyWithPhone: Boolean(f.onlyWithPhone),
    onlyMobile: Boolean(f.onlyMobile),
    website: ['with', 'without'].includes(f.website) ? f.website : 'any',
    minRating: number(f.minRating, 5),
    minReviews: Math.floor(number(f.minReviews, 100000)),
  };
}

/**
 * Confere os filtros. Um serviço de busca antigo não informa nota nem avaliações (campo ausente):
 * nesse caso o filtro é ignorado em vez de descartar tudo.
 */
export function matchesFilters(item, filters) {
  const phone = item.telefoneRaw || item.telefone;
  if (filters.onlyWithPhone && cleanPhone(phone).length < 10) return false;
  if (filters.onlyMobile && !isMobilePhone(phone)) return false;
  const hasSite = siteType(item.site) === 'site';
  if (filters.website === 'with' && !hasSite) return false;
  if (filters.website === 'without' && (hasSite || item.siteUnverified)) return false;
  if (filters.minRating && item.rating !== undefined && Number(item.rating || 0) < filters.minRating) return false;
  if (filters.minReviews && item.avaliacoes !== undefined && Number(item.avaliacoes || 0) < filters.minReviews) return false;
  return true;
}
