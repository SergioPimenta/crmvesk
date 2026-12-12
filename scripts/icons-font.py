"""Recorta a fonte de ícones Tabler só com os ícones em uso (lista gerada por scripts/icons.mjs).

Uso: node scripts/icons.mjs && python scripts/icons-font.py && node scripts/icons.mjs
Precisa só do fontTools (pip install fonttools). Gera WOFF (zlib), que não exige brotli.
"""
import json
from pathlib import Path

from fontTools import subset
from fontTools.ttLib import TTFont

ROOT = Path(__file__).resolve().parent.parent
SOURCE = ROOT / "node_modules/@tabler/icons-webfont/dist/fonts/tabler-icons.ttf"
USED = ROOT / "scripts/icons-used.json"
OUT_DIR = ROOT / "src/assets/icons"

codepoints = json.loads(USED.read_text(encoding="utf-8"))["codepoints"]
unicodes = [int(cp, 16) for cp in codepoints]

font = TTFont(SOURCE)
options = subset.Options()
options.flavor = "woff"
options.layout_features = []
options.name_IDs = []
options.notdef_outline = False
options.hinting = False
subsetter = subset.Subsetter(options)
subsetter.populate(unicodes=unicodes)
subsetter.subset(font)

# A fonte do Tabler guarda lsb=0 no hmtx, mas os glifos começam em xMin>0. O fontTools, ao gravar, vê essa
# diferença, desliga o bit 1 de head.flags e os navegadores passam a deslocar cada glifo para a esquerda
# (pelo xMin): ícones fora do centro. Gravar lsb = xMin em cada glifo deixa a fonte consistente.
glyf, hmtx = font["glyf"], font["hmtx"]
for name in font.getGlyphOrder():
    glyph = glyf[name]
    if glyph.numberOfContours == 0:
        continue
    glyph.recalcBounds(glyf)
    hmtx[name] = (hmtx[name][0], glyph.xMin)

OUT_DIR.mkdir(parents=True, exist_ok=True)
out = OUT_DIR / "tabler-subset.woff"
font.flavor = "woff"
font.save(out)

cmap = font.getBestCmap()
kept = sorted(f"{u:x}" for u in unicodes if u in cmap)
(OUT_DIR / "tabler-subset.json").write_text(json.dumps({"codepoints": kept}, indent=1) + "\n", encoding="utf-8")
print(f"fonte recortada: {len(kept)} ícones, {out.stat().st_size // 1024} KB")
