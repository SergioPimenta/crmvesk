import { useEffect, useRef } from 'react';

type PollingOptions = {
  /** Intervalo com a aba visível. */
  visibleMs: number;
  /** Intervalo com a aba escondida/minimizada; `null` pausa até a pessoa voltar. */
  hiddenMs?: number | null;
  enabled?: boolean;
};

const isHidden = () => typeof document !== 'undefined' && document.visibilityState === 'hidden';

/**
 * Repete `callback` em intervalo, gastando menos quando ninguém está olhando: com a aba escondida usa `hiddenMs`
 * (ou pausa), e ao voltar a ficar visível executa na hora e retoma o ritmo normal. Não faz a chamada inicial —
 * quem usa continua carregando os dados ao montar, como antes.
 */
export function usePolling(callback: () => void, { visibleMs, hiddenMs = null, enabled = true }: PollingOptions) {
  const callbackRef = useRef(callback);
  callbackRef.current = callback;

  useEffect(() => {
    if (!enabled) return undefined;
    let timer: number | undefined;

    const schedule = () => {
      window.clearInterval(timer);
      timer = undefined;
      const ms = isHidden() ? hiddenMs : visibleMs;
      if (ms) timer = window.setInterval(() => callbackRef.current(), ms);
    };

    const onVisibility = () => {
      if (!isHidden()) callbackRef.current();
      schedule();
    };

    schedule();
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [enabled, visibleMs, hiddenMs]);
}
