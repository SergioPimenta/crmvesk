import { useEffect, useState } from 'react';
import { api } from '../../services/api';

export type EmbeddedSignupConfig =
  | { available: false }
  | { available: true; appId: string; configId: string; graphVersion: string };

/** `null` enquanto consulta. Sem permissão ou sem o app da Meta configurado, o botão não aparece. */
export function useEmbeddedSignupConfig(enabled: boolean): EmbeddedSignupConfig | null {
  const [config, setConfig] = useState<EmbeddedSignupConfig | null>(null);

  useEffect(() => {
    if (!enabled) return;
    let active = true;
    api
      .get<EmbeddedSignupConfig>('/whatsapp/embedded/config')
      .then((data) => active && setConfig(data))
      .catch(() => active && setConfig({ available: false }));
    return () => {
      active = false;
    };
  }, [enabled]);

  return enabled ? config : { available: false };
}
