import test from 'node:test';
import assert from 'node:assert/strict';
import { splitLinks } from '../../src/utils/linkify.ts';

const hrefs = (text) => splitLinks(text).filter((p) => p.href).map((p) => p.href);

test('reconhece endereços com e sem http, sem perder nada do texto', () => {
  const text = 'Veja https://chatgpt.com/s/m_6b1dd823, www.vesk.com.br e crm.vesk.com.br/admin?a=1&b=2. Ou wa.me/5541999999999!';
  assert.deepEqual(hrefs(text), [
    'https://chatgpt.com/s/m_6b1dd823',
    'https://www.vesk.com.br',
    'https://crm.vesk.com.br/admin?a=1&b=2',
    'https://wa.me/5541999999999',
  ]);
  assert.equal(splitLinks(text).map((p) => p.text).join(''), text);
});

test('pontuação e parênteses da frase ficam fora do link', () => {
  assert.deepEqual(hrefs('(veja https://a.com/x).'), ['https://a.com/x']);
  assert.deepEqual(hrefs('https://pt.wikipedia.org/wiki/Teste_(x)'), ['https://pt.wikipedia.org/wiki/Teste_(x)']);
});

test('e-mail, arquivo, número e palavra colada no ponto não viram link', () => {
  for (const text of ['joao@gmail.com', 'maria.silva@empresa.com.br', 'foto.jpg', 'R$ 1.500,00', 'ok.me liga', 'certo.Obrigado', 'http://']) {
    assert.deepEqual(hrefs(text), [], text);
  }
});

test('só gera endereços http ou https', () => {
  assert.deepEqual(hrefs('javascript:alert(1) data:text/html,x ftp://x'), []);
});
