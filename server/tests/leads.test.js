import test from 'node:test';
import assert from 'node:assert/strict';
import { installDb, startApp, signToken, userRow, authHeader, findCall } from './helpers.js';
import scrapingRouter from '../routes/scraping.js';
import { filterNewResults, loadExclusions } from '../services/scrapingDedupeService.js';
import { cleanPhone, matchesFilters, phoneKey, sanitizeFilters, siteKey, siteType } from '../utils/leads.js';

test('telefone: tira 55 e zero do DDD, mantém 0800 e ignora o nono dígito', () => {
  assert.equal(cleanPhone('+55 41 3350-4417'), '4133504417');
  assert.equal(cleanPhone('04133504417'), '4133504417');
  assert.equal(cleanPhone('0800 123 4567'), '08001234567');
  assert.equal(phoneKey('(41) 99999-1111'), phoneKey('+55 41 9999-1111'));
});

test('links de redes sociais e WhatsApp não se confundem entre empresas', () => {
  assert.equal(siteType('https://wa.me/message/AAA'), 'whatsapp');
  assert.equal(siteType('https://www.instagram.com/clinica.a'), 'social');
  assert.equal(siteType('http://clinicaa.com.br/x'), 'site');
  assert.notEqual(siteKey('https://instagram.com/clinica.a'), siteKey('https://instagram.com/clinica.b'));
  assert.notEqual(siteKey('https://wa.me/message/AAA'), siteKey('https://wa.me/message/BBB'));
  assert.equal(siteKey('https://www.clinicaa.com.br/contato?x=1'), 'clinicaa.com.br');
  // Domínio compartilhado sem caminho não identifica ninguém.
  assert.equal(siteKey('https://instagram.com/'), '');
});

test('filtros: site, celular, nota e avaliações; serviço antigo sem nota não é zerado', () => {
  const lead = { telefone: '(41) 99999-1111', site: 'https://instagram.com/x', rating: 4.6, avaliacoes: 30 };
  assert.ok(matchesFilters(lead, sanitizeFilters({ website: 'without', onlyMobile: true, minRating: 4.5 })));
  assert.ok(!matchesFilters(lead, sanitizeFilters({ website: 'with' })));
  assert.ok(!matchesFilters(lead, sanitizeFilters({ minReviews: 50 })));
  assert.ok(!matchesFilters({ ...lead, telefone: '(41) 3333-1111' }, sanitizeFilters({ onlyMobile: true })));
  assert.ok(matchesFilters({ telefone: '(41) 99999-1111', site: '' }, sanitizeFilters({ minRating: 4.8 })));
  assert.deepEqual(sanitizeFilters({ website: 'x', minRating: 99 }), {
    onlyWithPhone: false,
    onlyMobile: false,
    website: 'any',
    minRating: 5,
    minReviews: 0,
  });
});

test('sem conferir o site, a empresa não entra como "sem site"; serviço antigo é sinalizado', async () => {
  assert.ok(!matchesFilters({ site: '', siteUnverified: true }, sanitizeFilters({ website: 'without' })));
  installDb(() => undefined);
  const antigo = await filterNewResults(1, 'x', [{ nome: 'A', telefone: '(41) 99999-1111', site: '' }], 5);
  assert.equal(antigo.outdatedScraper, true);
  const novo = await filterNewResults(1, 'x', [{ nome: 'B', telefone: '(41) 99999-3333', site: '', rating: null }], 5);
  assert.equal(novo.outdatedScraper, false);
});

test('o que não passa nos filtros não é marcado como visto', async () => {
  installDb(() => undefined);
  const data = await filterNewResults(
    1,
    'x',
    [
      { nome: 'Com site', telefone: '(41) 99999-1111', site: 'https://a.com.br', mapsId: '0x1:0x1' },
      { nome: 'Sem site', telefone: '(41) 99999-2222', site: '', mapsId: '0x1:0x2' },
    ],
    10,
    { website: 'without' }
  );
  assert.deepEqual(data.results.map((r) => r.nome), ['Sem site']);
  assert.equal(data.skipped.filtered, 1);
  const insert = findCall(/INSERT INTO scraping_seen/);
  assert.ok(insert.params.includes('place:0x1:0x2'));
  assert.ok(!insert.params.includes('place:0x1:0x1'));
});

test('exclusões enviadas ao coletor juntam contatos, conversas e histórico', async () => {
  installDb((sql) => {
    if (/FROM contacts/.test(sql)) return [{ nome: 'Loja Ágil', telefone: '', site: 'https://instagram.com/agil' }];
    if (/FROM whatsapp_chats/.test(sql)) return [{ remote_jid: '5541977773333@s.whatsapp.net' }];
    if (/FROM scraping_seen/.test(sql)) {
      return [{ result_key: 'tel:5541966664444' }, { result_key: 'place:0x2:0x3' }, { result_key: 'nome:padaria|rua 1' }];
    }
    return undefined;
  });
  const out = await loadExclusions(1);
  assert.deepEqual(out.phones.sort(), [phoneKey('41966664444'), phoneKey('41977773333')].sort());
  assert.deepEqual(out.sites, ['instagram.com/agil']);
  assert.deepEqual(out.names.sort(), ['loja agil', 'padaria']);
  assert.deepEqual(out.places, ['0x2:0x3']);
});

test('buscar leads exige a permissão de importar contatos', async () => {
  for (const [permissions, status] of [[[], 403], [['crm.import'], 200]]) {
    installDb((sql) => {
      if (/^SELECT permissions FROM access_profiles/.test(sql)) return [{ permissions }];
      if (/^SELECT id, email, role, active, account_id/.test(sql)) return [userRow({ profile_id: 20 })];
      return undefined;
    });
    const app = await startApp({ '/api/scraping': scrapingRouter });
    try {
      const res = await fetch(`${app.url}/api/scraping/maps/history`, { headers: authHeader(signToken()) });
      assert.equal(res.status, status);
    } finally {
      await app.close();
    }
  }
});
