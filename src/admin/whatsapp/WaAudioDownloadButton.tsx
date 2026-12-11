import { useState } from 'react';
import { convertAudioBlobToMp3 } from '../../utils/audioToMp3';

type Props = {
  url: string;
  name?: string;
};

function triggerDownload(blob: Blob, filename: string) {
  const objectUrl = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = objectUrl;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(objectUrl);
}

/**
 * Baixa o áudio da conversa em MP3. O WhatsApp entrega áudio em OGG/Opus, que não toca em vários players
 * fora do navegador (ex.: Windows Media Player) — converte no próprio navegador com o mesmo encoder já usado
 * para enviar áudios gravados (src/utils/audioToMp3.ts), sem precisar de servidor.
 */
const WaAudioDownloadButton = ({ url, name }: Props) => {
  const [busy, setBusy] = useState(false);

  const handleClick = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error('Não foi possível baixar o áudio original.');
      const sourceBlob = await res.blob();
      const mp3Blob = await convertAudioBlobToMp3(sourceBlob);
      const filename = `${(name || 'audio').replace(/\.[^./]+$/, '')}.mp3`;
      triggerDownload(mp3Blob, filename);
    } catch {
      // Não deu pra converter (ex.: navegador sem suporte a decodificar o áudio) — baixa o arquivo original mesmo assim.
      const fallback = url.includes('blob.vercel-storage.com')
        ? url + (url.includes('?') ? '&' : '?') + 'download=1'
        : url;
      window.open(fallback, '_blank');
    } finally {
      setBusy(false);
    }
  };

  return (
    <button
      type="button"
      className="wa-media-download"
      onClick={() => void handleClick()}
      disabled={busy}
    >
      <i className={busy ? 'ti ti-loader-2 wa-spin' : 'ti ti-download'} aria-hidden="true" />
      <span>{busy ? 'Convertendo…' : 'Baixar áudio (MP3)'}</span>
    </button>
  );
};

export default WaAudioDownloadButton;
