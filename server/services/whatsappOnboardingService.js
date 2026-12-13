// Conexão do WhatsApp em um clique (Cadastro Incorporado / Embedded Signup da Meta), com o aplicativo do
// próprio CRM. A configuração manual (app do cliente) continua em whatsappService.saveSettings, sem mudanças.
import crypto from 'crypto';
import pool from '../db.js';
import {
  GRAPH_API_VERSION,
  digitsOnly,
  exchangeSignupCode,
  listPhoneNumbers,
  registerPhoneNumber,
  requestBusinessAppSync,
  subscribeWithOverride,
  unsubscribeApp,
} from './metaWhatsAppClient.js';
import { getSettings, invalidateConnectionStatus, webhookUrlFor } from './whatsappService.js';

const COEXISTENCE_EVENT = 'FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING';

function fail(message, statusCode = 400) {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
}

function platformApp() {
  return {
    appId: String(process.env.META_APP_ID || '').trim(),
    appSecret: String(process.env.META_APP_SECRET || '').trim(),
    configId: String(process.env.META_ES_CONFIG_ID || '').trim(),
  };
}

/** O que o navegador precisa para abrir a janela da Meta. Nada secreto sai daqui. */
export function embeddedSignupConfig() {
  const { appId, appSecret, configId } = platformApp();
  if (!appId || !appSecret || !configId) return { available: false };
  return { available: true, appId, configId, graphVersion: GRAPH_API_VERSION };
}

function pickNumber(numbers, phoneNumberId) {
  if (phoneNumberId) {
    const chosen = numbers.find((n) => String(n.id) === phoneNumberId);
    if (!chosen) throw fail('O número escolhido não pertence à conta do WhatsApp informada pela Meta.');
    return chosen;
  }
  // No fluxo do app WhatsApp Business a Meta devolve só a conta: o número é o que está no celular.
  const onPhone = numbers.filter((n) => n.is_on_biz_app);
  if (onPhone.length === 1) return onPhone[0];
  if (numbers.length === 1) return numbers[0];
  if (!numbers.length) throw fail('A Meta não devolveu nenhum número nessa conta. Tente conectar de novo.');
  throw fail('Essa conta tem mais de um número. Use a configuração manual e informe o Phone Number ID.');
}

export async function connectEmbeddedSignup(userId, { code, wabaId, phoneNumberId, event } = {}) {
  const app = platformApp();
  if (!app.appId || !app.appSecret || !app.configId) {
    throw fail('A conexão em um clique ainda não está habilitada neste CRM.');
  }

  const waba = String(wabaId || '').trim();
  const phoneId = String(phoneNumberId || '').trim();
  if (!String(code || '').trim() || !/^\d+$/.test(waba) || (phoneId && !/^\d+$/.test(phoneId))) {
    throw fail('A Meta não concluiu o cadastro. Tente conectar de novo.');
  }

  const existing = await getSettings(userId);
  if (existing && existing.connectionMethod !== 'embedded') {
    // Não sobrescreve uma configuração manual: quem já usa o WhatsApp continua como está.
    throw fail('Já existe uma configuração manual. Desconecte antes de conectar pelo botão; as conversas são mantidas.', 409);
  }

  const token = await exchangeSignupCode(String(code).trim(), app.appId, app.appSecret);
  const number = pickNumber(await listPhoneNumbers(waba, token), phoneId);
  const numberId = String(number.id);

  const [others] = await pool.query(
    "SELECT user_id FROM whatsapp_settings WHERE provider = 'meta' AND instance_name = ? AND user_id <> ?",
    [numberId, userId]
  );
  if (others.length) throw fail('Este número já está conectado em outra conta do CRM.', 409);

  const coexistence = event === COEXISTENCE_EVENT || Boolean(number.is_on_biz_app);
  const webhookSecret = existing?.webhookSecret || crypto.randomBytes(24).toString('hex');
  const phone = digitsOnly(number.display_phone_number);

  // Gravado antes de inscrever o webhook: a Meta confere a URL na mesma hora e precisa achar o segredo.
  await pool.query(
    `INSERT INTO whatsapp_settings
       (user_id, provider, base_url, instance_name, api_key, phone, status, webhook_secret, app_secret, waba_id,
        meta_app_id, connection_method, coexistence)
     VALUES (?, 'meta', '', ?, ?, ?, 'disconnected', ?, '', ?, ?, 'embedded', ?)
     ON CONFLICT (user_id) DO UPDATE SET
       provider = 'meta',
       base_url = '',
       instance_name = EXCLUDED.instance_name,
       api_key = EXCLUDED.api_key,
       phone = EXCLUDED.phone,
       app_secret = '',
       waba_id = EXCLUDED.waba_id,
       meta_app_id = EXCLUDED.meta_app_id,
       connection_method = 'embedded',
       coexistence = EXCLUDED.coexistence`,
    [userId, numberId, token, phone, webhookSecret, waba, app.appId, coexistence]
  );

  try {
    await subscribeWithOverride(waba, token, webhookUrlFor(userId, webhookSecret), webhookSecret);
  } catch (err) {
    if (!existing) await pool.query('DELETE FROM whatsapp_settings WHERE user_id = ?', [userId]);
    invalidateConnectionStatus(userId);
    throw fail(`A Meta não aceitou o endereço de recebimento de mensagens: ${err.message}`);
  }

  const warnings = [];
  let pin;
  if (coexistence) {
    // Contatos primeiro, depois conversas. Cada pedido só pode ser feito uma vez, até 24 h após conectar.
    for (const [syncType, column, label] of [
      ['smb_app_state_sync', 'sync_contacts_request_id', 'os nomes dos contatos'],
      ['history', 'sync_history_request_id', 'as conversas antigas'],
    ]) {
      try {
        const data = await requestBusinessAppSync(numberId, token, syncType);
        await pool.query(`UPDATE whatsapp_settings SET ${column} = ? WHERE user_id = ?`, [
          String(data?.request_id || ''),
          userId,
        ]);
      } catch (err) {
        console.warn(`WhatsApp sync ${syncType}:`, err.message);
        warnings.push(`Não foi possível pedir ${label} à Meta: ${err.message}`);
      }
    }
  } else if (number.is_on_biz_app !== false) {
    // Registrar tira o número do aplicativo, e as conversas do celular se perdem com ele. Só registramos quando a
    // Meta afirma que o número não está no app; na dúvida, fica sem registrar.
    warnings.push(
      'A Meta não confirmou que este número está fora do aplicativo WhatsApp Business, então ele não foi registrado ' +
        'para envio, para não correr o risco de tirá-lo do celular. Desconecte e conecte de novo; se repetir, fale com o suporte.'
    );
  } else {
    // Número só na API: precisa ser registrado, com um PIN de duas etapas.
    const newPin = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
    try {
      await registerPhoneNumber(numberId, token, newPin);
      pin = newPin;
    } catch (err) {
      console.warn('WhatsApp register:', err.message);
      warnings.push(`O número não foi registrado para envio: ${err.message}`);
    }
  }

  await pool.query("UPDATE whatsapp_settings SET status = 'connected' WHERE user_id = ?", [userId]);
  invalidateConnectionStatus(userId);

  return { connected: true, phone, displayName: number.verified_name || '', coexistence, warnings, pin };
}

/** Ao desconectar uma conexão feita pelo botão, a Meta para de enviar mensagens para o CRM. */
export async function disconnectEmbedded(userId) {
  const settings = await getSettings(userId);
  if (settings?.connectionMethod !== 'embedded' || !settings.wabaId) return;

  const [others] = await pool.query('SELECT user_id FROM whatsapp_settings WHERE waba_id = ? AND user_id <> ?', [
    settings.wabaId,
    userId,
  ]);
  if (others.length) return;

  try {
    await unsubscribeApp(settings.wabaId, settings.apiKey);
  } catch (err) {
    console.warn('WhatsApp unsubscribe:', err.message);
  }
}
