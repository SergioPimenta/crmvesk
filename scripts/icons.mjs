// Gera src/styles/icons.generated.css só com os ícones Tabler que o código usa (em vez dos ~6.000 do pacote).
// Roda antes do dev e do build (sem dependências). A fonte recortada (src/assets/icons/tabler-subset.woff) vem de
// scripts/icons-font.py; se algum ícone novo ainda não estiver nela, o navegador baixa a fonte completa só para ele
// (unicode-range), então nenhum ícone some.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tablerDir = path.join(root, 'node_modules/@tabler/icons-webfont/dist');
const subsetJson = path.join(root, 'src/assets/icons/tabler-subset.json');
const outCss = path.join(root, 'src/styles/icons.generated.css');
const usedJson = path.join(root, 'scripts/icons-used.json');

const tablerCss = fs.readFileSync(path.join(tablerDir, 'tabler-icons.css'), 'utf8');
const codepoints = new Map(
  [...tablerCss.matchAll(/\.ti-([a-z0-9-]+):before\s*\{\s*content:\s*"\\([0-9a-f]+)"/g)].map((m) => [m[1], m[2]])
);

const used = new Map();
const walk = (dir) => {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!['node_modules', 'dist', '.git', 'assets'].includes(entry.name)) walk(p);
    } else if (/\.(tsx?|jsx?|mjs|css|html)$/.test(entry.name) && !p.endsWith('icons.generated.css')) {
      const text = fs.readFileSync(p, 'utf8');
      for (const m of text.matchAll(/(?<![a-z0-9-])ti-([a-z0-9]+(?:-[a-z0-9]+)*)/g)) {
        if (codepoints.has(m[1]) && !used.has(m[1])) used.set(m[1], path.relative(root, p));
      }
    }
  }
};
walk(path.join(root, 'src'));
walk(path.join(root, 'server'));
const names = [...used.keys()].sort();

const subset = fs.existsSync(subsetJson) ? JSON.parse(fs.readFileSync(subsetJson, 'utf8')) : { codepoints: [] };
const inSubset = new Set(subset.codepoints);
const notInSubset = names.filter((n) => !inSubset.has(codepoints.get(n)));

const unicodeRange = subset.codepoints.map((cp) => `U+${cp}`).join(', ');
const lines = [
  '/* Gerado por scripts/icons.mjs — não editar à mão. */',
  '@font-face {',
  '  font-family: "tabler-icons";',
  '  font-style: normal;',
  '  font-weight: 400;',
  '  font-display: block;',
  '  src: url("../../node_modules/@tabler/icons-webfont/dist/fonts/tabler-icons.woff2") format("woff2");',
  '}',
];
if (subset.codepoints.length) {
  lines.push(
    '@font-face {',
    '  font-family: "tabler-icons";',
    '  font-style: normal;',
    '  font-weight: 400;',
    '  font-display: block;',
    '  src: url("../assets/icons/tabler-subset.woff") format("woff");',
    `  unicode-range: ${unicodeRange};`,
    '}'
  );
}
lines.push(
  '.ti {',
  '  font-family: "tabler-icons" !important;',
  '  speak: none;',
  '  font-style: normal;',
  '  font-weight: normal;',
  '  font-variant: normal;',
  '  text-transform: none;',
  '  line-height: 1;',
  '  -webkit-font-smoothing: antialiased;',
  '  -moz-osx-font-smoothing: grayscale;',
  '}'
);
for (const n of names) lines.push(`.ti-${n}:before { content: "\\${codepoints.get(n)}"; }`);

fs.writeFileSync(outCss, `${lines.join('\n')}\n`);
fs.writeFileSync(usedJson, `${JSON.stringify({ codepoints: names.map((n) => codepoints.get(n)) }, null, 1)}\n`);

console.log(`ícones: ${names.length} em uso` + (notInSubset.length ? `; fora da fonte recortada: ${notInSubset.join(', ')} (rode "python scripts/icons-font.py")` : ''));
