import { useEffect, useMemo, useState } from 'react';
import Modal from '../../components/crm/Modal';
import { useCrmData } from '../../contexts/CrmDataContext';
import { api } from '../../services/api';
import { stageToContactEtapa } from '../../utils/crmStage';
import type { WaConversation } from './types';

type Props = {
  chat: WaConversation | null;
  onClose: () => void;
  /** Conversa ligada ao contato (novo ou já existente). */
  onLinked: (chatId: string, contatoId: string, nome: string) => void;
};

const onlyDigits = (v: string) => v.replace(/\D/g, '');

/** O nome que veio do WhatsApp às vezes é só o número: nesse caso o campo começa vazio. */
const suggestedName = (chat: WaConversation) => {
  const nome = chat.nome.trim();
  return onlyDigits(nome) === onlyDigits(chat.phone) ? '' : nome;
};

/** Cadastro rápido de quem está conversando e ainda não está na base de contatos. */
const QuickContactModal = ({ chat, onClose, onLinked }: Props) => {
  const { contacts, companies, stages, activePipelineId, addContact } = useCrmData();
  const sortedStages = useMemo(() => [...stages].sort((a, b) => a.pos - b.pos), [stages]);

  const [nome, setNome] = useState('');
  const [email, setEmail] = useState('');
  const [empresaId, setEmpresaId] = useState('');
  const [stageKey, setStageKey] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!chat) return;
    setNome(suggestedName(chat));
    setEmail('');
    setEmpresaId('');
    // Quem já está conversando passou da entrada: começa na segunda etapa, se houver.
    setStageKey((sortedStages[1] ?? sortedStages[0])?.stageKey ?? '');
    setError('');
    setSaving(false);
  }, [chat, sortedStages]);

  // Mesmo critério do servidor ao ligar conversas a contatos: últimos 8 dígitos do telefone.
  const existing = useMemo(() => {
    if (!chat) return null;
    const tail = onlyDigits(chat.phone).slice(-8);
    if (tail.length < 8) return null;
    return contacts.find((c) => onlyDigits(c.telefone || '').endsWith(tail)) ?? null;
  }, [chat, contacts]);

  if (!chat) return null;

  const link = async (contatoId: string, contatoNome: string) => {
    await api.put(`/whatsapp/chats/${chat.id}/contact`, { contactId: Number(contatoId) });
    onLinked(chat.id, contatoId, contatoNome);
  };

  const linkExisting = async () => {
    if (!existing) return;
    setSaving(true);
    setError('');
    try {
      await link(existing.id, existing.nome);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Não foi possível vincular o contato.');
      setSaving(false);
    }
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const nomeFinal = nome.trim();
    if (!nomeFinal) {
      setError('Informe o nome do contato.');
      return;
    }
    const stage = sortedStages.find((s) => s.stageKey === stageKey);
    setSaving(true);
    setError('');
    try {
      const id = await addContact({
        nome: nomeFinal,
        email: email.trim(),
        telefone: `+${onlyDigits(chat.phone)}`,
        empresaId: empresaId || undefined,
        tipo: 'Lead',
        etapa: stage ? stageToContactEtapa(stage.stageKey, stage.titulo) : 'Prospecção',
        precisaFollowUp: false,
        ultimaInteracao: 'Cadastrado pelo WhatsApp',
        pipelineId: activePipelineId || undefined,
        stageKey: stageKey || undefined,
      });
      await link(id, nomeFinal);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Não foi possível cadastrar o contato.');
      setSaving(false);
    }
  };

  return (
    <Modal open title="Cadastrar contato" description={`WhatsApp ${chat.phone}`} onClose={onClose}>
      {existing ? (
        <div className="wa-quick-existing">
          <i className="ti ti-user-search" aria-hidden="true" />
          <div>
            <strong>{existing.nome}</strong> já está nos contatos com este número.
          </div>
          <button type="button" className="crm-btn-primary" onClick={() => void linkExisting()} disabled={saving}>
            {saving ? 'Vinculando…' : 'Vincular à conversa'}
          </button>
        </div>
      ) : null}

      <form className="crm-form" onSubmit={submit}>
        <div className="crm-field" style={{ gridColumn: '1 / -1' }}>
          <label htmlFor="qc_nome">Nome</label>
          <input id="qc_nome" value={nome} onChange={(e) => setNome(e.target.value)} placeholder="Nome do cliente" autoFocus required />
        </div>
        <div className="crm-field">
          <label htmlFor="qc_email">E-mail (opcional)</label>
          <input id="qc_email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="cliente@empresa.com" />
        </div>
        <div className="crm-field">
          <label htmlFor="qc_empresa">Empresa (opcional)</label>
          <select id="qc_empresa" value={empresaId} onChange={(e) => setEmpresaId(e.target.value)}>
            <option value="">Sem empresa</option>
            {companies.map((co) => (
              <option key={co.id} value={co.id}>
                {co.nome}
              </option>
            ))}
          </select>
        </div>
        {sortedStages.length > 0 ? (
          <div className="crm-field" style={{ gridColumn: '1 / -1' }}>
            <label htmlFor="qc_etapa">Etapa no funil</label>
            <select id="qc_etapa" value={stageKey} onChange={(e) => setStageKey(e.target.value)}>
              {sortedStages.map((s) => (
                <option key={s.stageKey} value={s.stageKey}>
                  {s.titulo}
                </option>
              ))}
            </select>
          </div>
        ) : null}

        {error ? (
          <div className="wa-quick-error" role="alert" style={{ gridColumn: '1 / -1' }}>
            {error}
          </div>
        ) : null}

        <div className="crm-form-actions" style={{ gridColumn: '1 / -1' }}>
          <button type="button" className="crm-btn-secondary" onClick={onClose}>
            Cancelar
          </button>
          <button type="submit" className="crm-btn-primary" style={{ marginLeft: 'auto' }} disabled={saving}>
            {saving ? 'Cadastrando…' : existing ? 'Cadastrar mesmo assim' : 'Cadastrar contato'}
          </button>
        </div>
      </form>
    </Modal>
  );
};

export default QuickContactModal;
