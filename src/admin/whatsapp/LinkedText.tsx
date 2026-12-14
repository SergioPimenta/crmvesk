import { splitLinks } from '../../utils/linkify';

/** Texto da conversa com os endereços clicáveis, abrindo em outra aba. */
const LinkedText = ({ text }: { text: string }) => (
  <>
    {splitLinks(text).map((part, i) =>
      part.href ? (
        <a key={i} href={part.href} target="_blank" rel="noopener noreferrer" className="wa-link">
          {part.text}
        </a>
      ) : (
        part.text
      )
    )}
  </>
);

export default LinkedText;
