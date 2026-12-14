export type TextPart = { text: string; href?: string };

// Com "http(s)://" ou "www." vale qualquer endereço; sem isso, só terminações que não se confundem com palavras
// (quem escreve "ok.me liga" sem espaço não pode virar link).
const CANDIDATE =
  /(?:https?:\/\/|www\.)[^\s<>"]+|(?:[a-z0-9-]+\.)+(?:(?:com|net|org)(?:\.br)?|io|app|dev)(?![a-z0-9@-]|\.[a-z0-9])(?:[/?#][^\s<>"]*)?|(?:wa\.me|bit\.ly)\/[^\s<>"]+/giu;

const count = (text: string, char: string) => text.split(char).length - 1;

/** Tira a pontuação da frase que vem grudada no fim ("veja em site.com."), mas mantém parênteses do endereço. */
function trimEnd(url: string): string {
  let out = url;
  for (;;) {
    const last = out.slice(-1);
    const closes = last === ')' && count(out, ')') > count(out, '(');
    if (!closes && !/[.,;:!?'…*_~\]}]/.test(last)) return out;
    out = out.slice(0, -1);
  }
}

/** Separa o texto em trechos comuns e links (sempre http ou https). */
export function splitLinks(text: string): TextPart[] {
  const parts: TextPart[] = [];
  let done = 0;
  for (const match of text.matchAll(CANDIDATE)) {
    const start = match.index;
    // Colado no que vem antes: é parte de um e-mail ou de outra palavra, não um endereço.
    if (start < done || /[\p{L}\p{N}_@.-]$/u.test(text.slice(0, start))) continue;
    const url = trimEnd(match[0]);
    if (/^(https?:\/\/|www\.)$/i.test(url) || /^(https?:\/\/|www)$/i.test(url)) continue;
    if (start > done) parts.push({ text: text.slice(done, start) });
    parts.push({ text: url, href: /^https?:\/\//i.test(url) ? url : `https://${url}` });
    done = start + url.length;
  }
  if (done < text.length) parts.push({ text: text.slice(done) });
  return parts;
}
