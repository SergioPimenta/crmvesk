import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { put } from '@vercel/blob/client';
import CrmLayout from '../components/crm/CrmLayout';
import BulkMessagingModal from '../components/crm/BulkMessagingModal';
import BulkFinishModal from './whatsapp/BulkFinishModal';
import WaAttachPreview from '../components/crm/WaAttachPreview';
import { useCrmData, type Contact } from '../contexts/CrmDataContext';
import { useAuth } from '../contexts/AuthContext';
import { api } from '../services/api';
import { withDisplayColors } from '../utils/pipelineDeals';
import { usePolling } from '../utils/usePolling';
import { buildChatTimeline } from '../utils/waChatFormat';
import { computeMessagingWindow } from '../utils/whatsappWindow';
import { nationalDigitsFromContactPhone } from '../utils/countryDialCodes';
import { EditContactModal } from './contatos/ContactModals';
import { useContactForm } from './contatos/useContactForm';
import ChatHeader from './whatsapp/ChatHeader';
import Composer from './whatsapp/Composer';
import ContactPickerModal from './whatsapp/ContactPickerModal';
import ConversationList from './whatsapp/ConversationList';
import MessageList from './whatsapp/MessageList';
import NewAttendanceModal, { type NewAttendancePrefill } from './whatsapp/NewAttendanceModal';
import QuickContactModal from './whatsapp/QuickContactModal';
import QuickRepliesModal from './whatsapp/QuickRepliesModal';
import ActivityModal, { type ActivityDefaults } from './agenda/ActivityModal';
import TransferModal from './whatsapp/TransferModal';
import {
  MEDIA_BYTES_LIMITS,
  mediaKindFromMime,
  whatsappUploadMime,
  type ListTab,
  type QuickReply,
  type TeamMember,
  type WaConversation,
  type WaMessage,
} from './whatsapp/types';
import { useAudioRecorder } from './whatsapp/useAudioRecorder';
import { usePendingAttachments } from './whatsapp/usePendingAttachments';
import WhatsAppOneClick from '../components/integrations/WhatsAppOneClick';
import { useEmbeddedSignupConfig } from '../components/integrations/useEmbeddedSignup';
import { useWaitingAlert } from './whatsapp/useWaitingAlert';

const WhatsApp = () => {
  const { contacts, deals, stages, activePipelineId, updateContact, setWhatsappUnread, refreshDeals } =
    useCrmData();
  const { user: authUser, can } = useAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const [claimingId, setClaimingId] = useState<string | null>(null);
  const [quickReplies, setQuickReplies] = useState<QuickReply[]>([]);
  const [quickRepliesOpen, setQuickRepliesOpen] = useState(false);
  const [schedule, setSchedule] = useState<ActivityDefaults | null>(null);
  const [query, setQuery] = useState('');
  const [draft, setDraft] = useState('');
  const [conversations, setConversations] = useState<WaConversation[]>([]);
  const [pinnedIds, setPinnedIds] = useState<Set<string>>(() => new Set());
  const [registerChat, setRegisterChat] = useState<WaConversation | null>(null);
  const [messages, setMessages] = useState<WaMessage[]>([]);
  const [messagesLoading, setMessagesLoading] = useState(false);
  const [messagesLoadedFor, setMessagesLoadedFor] = useState<string | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [waStatus, setWaStatus] = useState<'disconnected' | 'connecting' | 'connected'>('disconnected');
  const [configured, setConfigured] = useState(false);
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [finishing, setFinishing] = useState(false);
  const [listTab, setListTab] = useState<ListTab>('andamento');
  const [teamMembers, setTeamMembers] = useState<TeamMember[]>([]);
  const [transferOpen, setTransferOpen] = useState(false);
  const [transferring, setTransferring] = useState(false);
  const [error, setError] = useState('');
  const [sendError, setSendError] = useState('');
  const [contactPickerOpen, setContactPickerOpen] = useState(false);
  const [newAttendanceOpen, setNewAttendanceOpen] = useState(false);
  const [bulkMessagingOpen, setBulkMessagingOpen] = useState(false);
  const [attachOpen, setAttachOpen] = useState(false);
  const messagesContainerRef = useRef<HTMLDivElement>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const prevActiveIdRef = useRef<string | null>(null);
  const scrolledForChatRef = useRef<string | null>(null);
  const activeChatIdRef = useRef<string | null>(null);
  const scrollOnNextMessagesRef = useRef(false);

  const loadChats = useCallback(async () => {
    try {
      const data = await api.get<{
        configured: boolean;
        status: typeof waStatus;
        chats: WaConversation[];
      }>('/whatsapp/chats');
      setConfigured(data.configured);
      setWaStatus(data.status || 'disconnected');
      setConversations(data.chats || []);
      setError('');
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Erro ao carregar conversas');
    }
  }, []);

  const signup = useEmbeddedSignupConfig(can('whatsapp.manage') && !configured && !loading);
  const oneClick = !configured && signup?.available ? signup : null;

  const loadMessages = useCallback(async (chatId: string, { showLoading = false } = {}) => {
    if (showLoading) setMessagesLoading(true);
    try {
      const data = await api.get<{ messages: WaMessage[] }>(`/whatsapp/chats/${chatId}/messages`);
      if (activeChatIdRef.current !== chatId) return;
      setMessages(data.messages || []);
      setMessagesLoadedFor(chatId);
    } catch {
      if (activeChatIdRef.current !== chatId) return;
      if (showLoading) {
        setMessages([]);
        setMessagesLoadedFor(null);
      }
    } finally {
      if (showLoading && activeChatIdRef.current === chatId) setMessagesLoading(false);
    }
  }, []);

  const loadQuickReplies = useCallback(async () => {
    try {
      const data = await api.get<{ replies: QuickReply[] }>('/whatsapp/quick-replies');
      setQuickReplies(data.replies || []);
    } catch {
      setQuickReplies([]);
    }
  }, []);

  useEffect(() => {
    void loadQuickReplies();
  }, [loadQuickReplies]);

  const loadTeamMembers = useCallback(async () => {
    try {
      const data = await api.get<TeamMember[]>('/whatsapp/team-members');
      setTeamMembers(Array.isArray(data) ? data : []);
    } catch {
      setTeamMembers([]);
    }
  }, []);

  useEffect(() => {
    void (async () => {
      setLoading(true);
      await Promise.all([loadChats(), loadTeamMembers()]);
      setLoading(false);
    })();
  }, [loadChats, loadTeamMembers]);

  // Lista e mensagens só se atualizam com a aba visível; os avisos de mensagem nova seguem pelo push e pelo
  // contador de não lidas (useCrmNotifications). Ao voltar para a aba, atualiza na hora.
  usePolling(() => void loadChats(), { visibleMs: 12000, enabled: waStatus === 'connected' });

  useEffect(() => {
    activeChatIdRef.current = activeId;
    setSendError('');

    if (!activeId) {
      setMessages([]);
      setMessagesLoadedFor(null);
      setMessagesLoading(false);
      return undefined;
    }

    setMessages([]);
    setMessagesLoadedFor(null);
    void loadMessages(activeId, { showLoading: true });
    return undefined;
  }, [activeId, loadMessages]);

  usePolling(() => {
    if (activeChatIdRef.current) void loadMessages(activeChatIdRef.current);
  }, { visibleMs: 8000, enabled: Boolean(activeId) });

  // As etapas mostradas na lista vêm dos negócios, que o servidor também move (mensagem entregue, outro usuário).
  const syncStages = () => void refreshDeals().catch(() => undefined);
  useEffect(() => {
    syncStages();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  usePolling(syncStages, { visibleMs: 60000, enabled: waStatus === 'connected' });

  const [windowTick, setWindowTick] = useState(0);
  useEffect(() => {
    if (!activeId) return undefined;
    const id = window.setInterval(() => setWindowTick((t) => t + 1), 30000);
    return () => window.clearInterval(id);
  }, [activeId]);

  const scrollMessagesToBottom = useCallback((smooth: boolean) => {
    const el = messagesContainerRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior: smooth ? 'smooth' : 'auto' });
  }, []);

  useEffect(() => {
    const switchedChat = prevActiveIdRef.current !== activeId;
    prevActiveIdRef.current = activeId;

    if (switchedChat) {
      scrollOnNextMessagesRef.current = false;
      return;
    }

    if (scrollOnNextMessagesRef.current) {
      scrollMessagesToBottom(true);
      scrollOnNextMessagesRef.current = false;
    }
  }, [messages, activeId, scrollMessagesToBottom]);

  // Etapa do funil de cada contato: pega o negócio do funil ativo; na falta dele, qualquer outro negócio do contato.
  const stageKeyByContact = useMemo(() => {
    const map = new Map<string, string>();
    for (const d of deals) {
      if (!d.contatoId) continue;
      if (!map.has(d.contatoId) || d.pipelineId === activePipelineId) map.set(d.contatoId, d.stageKey);
    }
    return map;
  }, [deals, activePipelineId]);

  const sortedStages = useMemo(() => withDisplayColors([...stages].sort((a, b) => a.pos - b.pos)), [stages]);

  const stageOfContact = useCallback(
    (contatoId?: string | number | null) => {
      if (!contatoId) return undefined;
      const key = stageKeyByContact.get(String(contatoId));
      return key ? sortedStages.find((s) => s.stageKey === key) : undefined;
    },
    [stageKeyByContact, sortedStages]
  );

  const [stageFilter, setStageFilter] = useState<string | null>(null);

  const searchFiltered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return conversations;
    return conversations.filter(
      (c) =>
        c.nome.toLowerCase().includes(q) ||
        c.phone.toLowerCase().includes(q) ||
        c.lastMessage.toLowerCase().includes(q)
    );
  }, [conversations, query]);

  const filtered = useMemo(() => {
    if (!stageFilter) return searchFiltered;
    return searchFiltered.filter((c) => c.contatoId && stageKeyByContact.get(c.contatoId) === stageFilter);
  }, [searchFiltered, stageFilter, stageKeyByContact]);

  const stageCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const c of searchFiltered) {
      const key = c.contatoId && stageKeyByContact.get(c.contatoId);
      if (key) counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    return counts;
  }, [searchFiltered, stageKeyByContact]);

  const openConversations = useMemo(() => filtered.filter((c) => c.attendanceStatus !== 'closed'), [filtered]);
  const closedChats = useMemo(() => filtered.filter((c) => c.attendanceStatus === 'closed'), [filtered]);
  const waitingChats = useMemo(() => openConversations.filter((c) => !c.assignedTo), [openConversations]);
  const ongoingChats = useMemo(() => openConversations.filter((c) => Boolean(c.assignedTo)), [openConversations]);
  const queueChats = listTab === 'aguardando' ? waitingChats : listTab === 'andamento' ? ongoingChats : closedChats;
  // Fixadas sobem para o topo da fila, mantendo entre si a ordem da última mensagem.
  const tabChats = useMemo(() => {
    if (pinnedIds.size === 0) return queueChats;
    return [...queueChats.filter((c) => pinnedIds.has(c.id)), ...queueChats.filter((c) => !pinnedIds.has(c.id))];
  }, [queueChats, pinnedIds]);

  useEffect(() => {
    // Falha aqui não pode atrapalhar a lista: sem fixadas, a ordem continua a de sempre.
    api
      .get<{ chatIds: string[] }>('/whatsapp/pins')
      .then((data) => setPinnedIds(new Set(data.chatIds || [])))
      .catch(() => undefined);
  }, []);

  const togglePin = useCallback(
    (chatId: string) => {
      const pin = !pinnedIds.has(chatId);
      const apply = (on: boolean) =>
        setPinnedIds((prev) => {
          const next = new Set(prev);
          if (on) next.add(chatId);
          else next.delete(chatId);
          return next;
        });
      apply(pin);
      api.put(`/whatsapp/chats/${chatId}/pin`, { pinned: pin }).catch(() => apply(!pin));
    },
    [pinnedIds]
  );

  // Seleção em massa: guarda os ids marcados; vale só o que ainda está na fila aberta (o polling pode mudar a fila).
  const [selection, setSelection] = useState<Set<string> | null>(null);
  const [confirmFinishOpen, setConfirmFinishOpen] = useState(false);
  const [bulkFinishing, setBulkFinishing] = useState(false);
  const [bulkNotice, setBulkNotice] = useState('');
  const selectedChats = useMemo(() => {
    if (!selection || listTab === 'finalizados') return [];
    return conversations.filter(
      (c) =>
        selection.has(c.id) &&
        c.attendanceStatus !== 'closed' &&
        Boolean(c.assignedTo) === (listTab === 'andamento')
    );
  }, [conversations, selection, listTab]);

  const changeListTab = (tab: ListTab) => {
    setListTab(tab);
    setSelection(null);
    setBulkNotice('');
  };

  const toggleSelected = (id: string) =>
    setSelection((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  // Marca ou desmarca tudo o que a busca e o filtro mostram agora, sem mexer no que ficou fora deles.
  const toggleSelectAll = (on: boolean) =>
    setSelection((prev) => {
      const next = new Set(prev);
      for (const c of tabChats) {
        if (on) next.add(c.id);
        else next.delete(c.id);
      }
      return next;
    });

  const finishSelected = async () => {
    const ids = selectedChats.map((c) => c.id);
    if (!ids.length || bulkFinishing) return;
    setBulkFinishing(true);
    try {
      const { finished } = await api.post<{ finished: string[] }>('/whatsapp/bulk-finish', { chatIds: ids.map(Number) });
      const done = new Set(finished);
      setConversations((prev) => prev.map((c) => (done.has(c.id) ? { ...c, attendanceStatus: 'closed' } : c)));
      const skipped = ids.length - done.size;
      setBulkNotice(
        `${done.size === 1 ? '1 conversa finalizada' : `${done.size} conversas finalizadas`}.${
          skipped > 0 ? ` ${skipped} ficaram de fora: já estavam finalizadas ou agora são de outro usuário.` : ''
        }`
      );
      setSelection(null);
      setConfirmFinishOpen(false);
      await loadChats();
      if (activeChatIdRef.current && done.has(activeChatIdRef.current)) await loadMessages(activeChatIdRef.current);
    } catch (err: unknown) {
      setConfirmFinishOpen(false);
      alert(err instanceof Error ? err.message : 'Não foi possível finalizar as conversas');
      await loadChats();
    } finally {
      setBulkFinishing(false);
    }
  };

  const onContactLinked = useCallback((chatId: string, contatoId: string, nome: string) => {
    setConversations((prev) => prev.map((c) => (c.id === chatId ? { ...c, contatoId, nome } : c)));
    setRegisterChat(null);
  }, []);
  const waitingAlert = useWaitingAlert({ waitingCount: waitingChats.length, ready: !loading });

  const active = useMemo(
    () => filtered.find((c) => c.id === activeId) ?? tabChats[0] ?? null,
    [activeId, filtered, tabChats]
  );

  const chatTimeline = useMemo(() => buildChatTimeline(messages), [messages]);
  const messagingWindow = useMemo(() => {
    void windowTick;
    return computeMessagingWindow(messages);
  }, [messages, windowTick]);
  const isClosed = active?.attendanceStatus === 'closed';
  const messagesReady = Boolean(active?.id) && messagesLoadedFor === active.id && !messagesLoading;
  const outsideWindow =
    messagesReady && !isClosed && waStatus === 'connected' && !messagingWindow.withinWindow;

  // Envio como utilidade (Direct Send): escolha explícita a cada mensagem, porque o mau uso bloqueia a conta.
  const [utilityChatId, setUtilityChatId] = useState<string | null>(null);
  const utilityMode = outsideWindow && utilityChatId === active?.id;

  // Ao abrir uma conversa (ou trocar de conversa), sempre pula direto para a
  // mensagem mais recente — só uma vez por conversa, sem animação de rolagem.
  useEffect(() => {
    if (!messagesReady || !active) return;
    if (scrolledForChatRef.current === active.id) return;
    scrolledForChatRef.current = active.id;
    scrollMessagesToBottom(false);
  }, [messagesReady, active, scrollMessagesToBottom]);

  useEffect(() => {
    // No mobile a lista aparece primeiro; o usuário toca para abrir a conversa.
    // No desktop (2 painéis) mantemos a primeira conversa selecionada por padrão.
    const isMobile =
      typeof window !== 'undefined' && window.matchMedia('(max-width: 768px)').matches;
    if (isMobile) return;
    if (!activeId && tabChats[0]) setActiveId(tabChats[0].id);
  }, [tabChats, activeId]);

  const totalUnread = useMemo(() => conversations.reduce((n, c) => n + c.unread, 0), [conversations]);

  useEffect(() => {
    setWhatsappUnread(totalUnread);
  }, [totalUnread, setWhatsappUnread]);

  const selectConversation = (id: string) => {
    setActiveId(id);
    setConversations((prev) => prev.map((c) => (c.id === id ? { ...c, unread: 0 } : c)));
  };

  const sendMediaFile = async (file: File, opts?: { caption?: string }): Promise<boolean> => {
    if (!active || isClosed || sending) return false;
    setSendError('');
    // O Blob e a API da Meta não aceitam parâmetros de codec (ex.: "audio/webm;codecs=opus") nem HTML.
    const mimeType = whatsappUploadMime(file);
    const limit = MEDIA_BYTES_LIMITS[mediaKindFromMime(mimeType)];
    if (file.size > limit) {
      setSendError(`Arquivo muito grande. O limite é ${Math.floor(limit / 1024 / 1024)} MB.`);
      return false;
    }
    setSending(true);
    setAttachOpen(false);
    try {
      const caption = opts?.caption !== undefined ? opts.caption.trim() : draft.trim();
      const safeName = (file.name || 'arquivo').replace(/[^\w.\-()+]/g, '_');
      const pathname = `wa/out/${Date.now()}-${safeName}`;
      const tokenResponse = await api.post<{ type: string; clientToken: string }>(
        '/whatsapp/blob-upload-token',
        {
          type: 'blob.generate-client-token',
          payload: {
            pathname,
            callbackUrl: `${window.location.origin}/api/whatsapp/blob-upload-token`,
            clientPayload: null,
            multipart: false,
          },
        }
      );
      const blob = await put(pathname, file, {
        access: 'public',
        token: tokenResponse.clientToken,
        contentType: mimeType,
      });
      const data = await api.post<{ messages: WaMessage[] }>(`/whatsapp/chats/${active.id}/media`, {
        blobUrl: blob.url,
        mimeType,
        filename: file.name || 'arquivo',
        caption,
      });
      scrollOnNextMessagesRef.current = true;
      setMessages(data.messages || []);
      if (opts?.caption === undefined) setDraft('');
      await loadChats();
      return true;
    } catch (err: unknown) {
      setSendError(err instanceof Error ? err.message : 'Não foi possível enviar o arquivo.');
      return false;
    } finally {
      setSending(false);
    }
  };

  const recorder = useAudioRecorder({
    canRecord: Boolean(active) && !isClosed && !sending,
    onAudio: (file) => sendMediaFile(file),
    onError: setSendError,
  });

  const canAttach = Boolean(active) && !isClosed && messagesReady && !recorder.recording;

  const attachments = usePendingAttachments({
    canAttach,
    resetKey: active?.id,
    draft,
    setDraft,
    sending,
    sendMediaFile,
    setSendError,
    setAttachOpen,
  });

  const sendMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    const text = draft.trim();
    if (!text || !active || isClosed) return;
    setSending(true);
    setSendError('');
    try {
      const data = await api.post<{ messages: WaMessage[] }>(`/whatsapp/chats/${active.id}/messages`, {
        text,
        utility: utilityMode,
      });
      scrollOnNextMessagesRef.current = true;
      setMessages(data.messages || []);
      setDraft('');
      setUtilityChatId(null);
      await loadChats();
    } catch (err: unknown) {
      setSendError(err instanceof Error ? err.message : 'Não foi possível enviar a mensagem.');
    } finally {
      setSending(false);
    }
  };

  // Agendar um retorno a partir da conversa: abre a Agenda já com o contato, o telefone e um título sugerido.
  const openSchedule = () => {
    if (!active) return;
    const start = new Date();
    start.setMinutes(0, 0, 0);
    start.setHours(start.getHours() + 1);
    setSchedule({
      start,
      end: new Date(start.getTime() + 60 * 60_000),
      allDay: false,
      titulo: `Retorno: ${active.nome}`,
      tipo: 'Follow-up',
      contatoId: active.contatoId,
      descricao: `WhatsApp: ${active.nome} · ${active.phone}`,
    });
  };

  const sendNote = async (text: string): Promise<boolean> => {
    if (!active || isClosed) return false;
    setSendError('');
    try {
      const data = await api.post<{ messages: WaMessage[] }>(`/whatsapp/chats/${active.id}/notes`, { text });
      scrollOnNextMessagesRef.current = true;
      setMessages(data.messages || []);
      return true;
    } catch (err: unknown) {
      setSendError(err instanceof Error ? err.message : 'Não foi possível salvar a nota.');
      return false;
    }
  };

  const finishAttendance = async () => {
    if (!active || isClosed) return;
    const closedId = active.id;

    setConversations((prev) =>
      prev.map((c) => (c.id === closedId ? { ...c, attendanceStatus: 'closed' } : c))
    );

    setFinishing(true);
    try {
      await api.post(`/whatsapp/chats/${closedId}/attendance`, { status: 'closed' });
    } catch (err: unknown) {
      await loadChats();
      alert(err instanceof Error ? err.message : 'Não foi possível finalizar o atendimento');
    } finally {
      setFinishing(false);
    }
  };

  const transferChat = async (targetUserId: number | null) => {
    if (!active) return;
    const chatId = active.id;
    setTransferring(true);
    try {
      await api.put(`/whatsapp/chats/${chatId}/assign`, { userId: targetUserId });
      setTransferOpen(false);
      setListTab(targetUserId ? 'andamento' : 'aguardando');
      await loadChats();
    } catch (err: unknown) {
      alert(err instanceof Error ? err.message : 'Não foi possível transferir a conversa');
    } finally {
      setTransferring(false);
    }
  };

  const claimChat = async (chatId: string) => {
    if (!authUser?.id) return;
    setClaimingId(chatId);
    try {
      await api.put(`/whatsapp/chats/${chatId}/assign`, { userId: Number(authUser.id), claim: true });
      setListTab('andamento');
      await loadChats();
      selectConversation(chatId);
    } catch (err: unknown) {
      alert(err instanceof Error ? err.message : 'Não foi possível assumir a conversa');
      await loadChats();
    } finally {
      setClaimingId(null);
    }
  };

  // Painel de contato embutido no WhatsApp: ver/editar o contato sem sair da conversa.
  const [contactPanelOpen, setContactPanelOpen] = useState(false);
  const { form: contactForm, setForm: setContactForm, loadForEdit: loadContactForEdit } = useContactForm({
    isCreateOpen: false,
    pipelines: [],
    activePipelineId: null,
  });

  const openContactPanel = () => {
    if (!active?.contatoId) return;
    const contact = contacts.find((c) => c.id === active.contatoId);
    if (!contact) return;
    loadContactForEdit(contact);
    setContactPanelOpen(true);
  };

  const saveContactPanel = (e: React.FormEvent) => {
    e.preventDefault();
    if (!active?.contatoId) return;
    const current = contacts.find((c) => c.id === active.contatoId);
    if (!current) return;
    updateContact(active.contatoId, {
      ...current,
      nome: contactForm.nome.trim(),
      email: contactForm.email.trim(),
      telefone: contactForm.telefone.trim(),
      site: contactForm.site.trim(),
      tipo: contactForm.tipo,
      etapa: contactForm.etapa,
      ultimaInteracao: current.ultimaInteracao || 'Atualizado',
      precisaFollowUp: current.precisaFollowUp,
    });
    setContactPanelOpen(false);
  };

  // Fecha o painel de contato e abre a Agenda já preenchida pra este contato.
  const scheduleFromContactPanel = () => {
    setContactPanelOpen(false);
    openSchedule();
  };

  const [newAttendancePrefill, setNewAttendancePrefill] = useState<NewAttendancePrefill | null>(null);

  const openNewAttendance = () => {
    setNewAttendancePrefill(null);
    setNewAttendanceOpen(true);
  };

  const openNewAttendanceFromContact = (contact: Contact) => {
    const phone = contact.telefone?.replace(/\D/g, '') || '';
    if (phone.length < 10) {
      alert('Este contato não possui telefone válido para WhatsApp.');
      return;
    }
    setNewAttendancePrefill({
      national: nationalDigitsFromContactPhone(contact.telefone || ''),
      contactId: contact.id,
      name: contact.nome,
    });
    setContactPickerOpen(false);
    setNewAttendanceOpen(true);
  };

  const onAttendanceStarted = async ({ chat, messages: started }: { chat: WaConversation; messages: WaMessage[] }) => {
    await loadChats();
    setActiveId(chat.id);
    setMessages(started || []);
    scrollOnNextMessagesRef.current = true;
    setNewAttendanceOpen(false);
  };

  // Vindo do funil (?contato=ID): abre a conversa desse contato; sem conversa ainda, oferece iniciar uma.
  const contatoParam = searchParams.get('contato');
  useEffect(() => {
    if (!contatoParam || loading || waStatus !== 'connected') return;
    const chat = conversations.find((c) => String(c.contatoId ?? '') === contatoParam);
    if (chat) {
      setSelection(null);
      setListTab(chat.attendanceStatus === 'closed' ? 'finalizados' : chat.assignedTo ? 'andamento' : 'aguardando');
      setStageFilter(null);
      setQuery('');
      selectConversation(chat.id);
    } else {
      const contact = contacts.find((c) => c.id === contatoParam);
      if (contact) openNewAttendanceFromContact(contact);
    }
    navigate('/admin/whatsapp', { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [contatoParam, loading, waStatus, conversations, contacts]);

  return (
    <CrmLayout>
      {error ? (
        <div className="integration-hint" style={{ marginBottom: 12, borderColor: '#e0525240', color: '#e05252' }}>
          {error}
        </div>
      ) : null}

      {loading ? (
        <div className="wa-layout inbox wa-loading-shell" aria-busy="true" aria-label="Carregando WhatsApp">
          <div className="crm-card wa-list-skeleton" />
          <div className="crm-card wa-chat-skeleton" />
        </div>
      ) : !configured || waStatus !== 'connected' ? (
        oneClick ? (
          <div className="wa-connect-page">
            <WhatsAppOneClick config={oneClick} onConnected={() => void loadChats()} />
            <p className="wa-connect-alt">
              Já tem um app próprio na Meta? <Link to="/admin/integracoes?tab=whatsapp">Configurar manualmente</Link>
            </p>
          </div>
        ) : (
          <div className="crm-card" style={{ padding: 24, textAlign: 'center' }}>
            <i className="ti ti-brand-whatsapp" style={{ fontSize: 40, color: 'var(--vesk-sub)' }} aria-hidden="true" />
            <p style={{ color: 'var(--vesk-muted)', fontSize: 14, marginTop: 12 }}>
              Conecte o WhatsApp em Integrações (API oficial Meta) para ver e enviar mensagens.
            </p>
            <Link to="/admin/integracoes?tab=whatsapp" className="crm-btn-primary" style={{ display: 'inline-flex', marginTop: 12 }}>
              Ir para Integrações
            </Link>
          </div>
        )
      ) : (
        <div className={`wa-layout inbox${activeId ? ' has-active' : ''}`} aria-label="Chat WhatsApp">
          <ConversationList
            query={query}
            onQueryChange={setQuery}
            onRefresh={() => void loadChats()}
            stageOf={stageOfContact}
            listTab={listTab}
            onListTabChange={changeListTab}
            selectedIds={selection}
            selectedCount={selectedChats.length}
            onStartSelection={() => {
              setSelection(new Set());
              setBulkNotice('');
            }}
            onCancelSelection={() => setSelection(null)}
            onToggleSelected={toggleSelected}
            onToggleSelectAll={toggleSelectAll}
            onFinishSelected={() => setConfirmFinishOpen(true)}
            notice={bulkNotice}
            onDismissNotice={() => setBulkNotice('')}
            waitingChats={waitingChats}
            ongoingChats={ongoingChats}
            closedChats={closedChats}
            tabChats={tabChats}
            stages={sortedStages}
            stageFilter={stageFilter}
            onStageFilterChange={setStageFilter}
            stageCounts={stageCounts}
            loading={loading}
            activeId={active?.id}
            authUserId={authUser?.id}
            claimingId={claimingId}
            onSelect={selectConversation}
            onClaim={(id) => void claimChat(id)}
            onOpenContactPicker={() => setContactPickerOpen(true)}
            onOpenBulk={can('whatsapp.broadcast') ? () => setBulkMessagingOpen(true) : undefined}
            onOpenNewAttendance={openNewAttendance}
            soundOn={waitingAlert.soundOn}
            onToggleSound={waitingAlert.toggleSound}
            onOpenQuickReplies={() => setQuickRepliesOpen(true)}
            pinnedIds={pinnedIds}
            onTogglePin={togglePin}
          />

          <div
            className="wa-chat crm-card inbox-view"
            aria-label="Mensagens da conversa"
            onDragEnter={attachments.onChatDragEnter}
            onDragOver={attachments.onChatDragOver}
            onDragLeave={attachments.onChatDragLeave}
            onDrop={attachments.onChatDrop}
          >
            {attachments.dragActive ? (
              <div className="wa-drop-overlay" aria-hidden="true">
                <div className="wa-drop-overlay-box">
                  <i className="ti ti-cloud-upload" />
                  <span>Arraste arquivo aqui</span>
                </div>
              </div>
            ) : null}
            {attachments.pending.length > 0 ? (
              <WaAttachPreview
                items={attachments.pending}
                activeIndex={attachments.pendingIndex}
                sending={sending}
                error={sendError}
                onSelect={attachments.setPendingIndex}
                onCaptionChange={attachments.updateCaption}
                onRemove={attachments.removePending}
                onAddFiles={attachments.addPendingFiles}
                onClose={attachments.clearPending}
                onSend={() => void attachments.sendPending()}
                onDismissError={() => setSendError('')}
              />
            ) : null}
            {active ? (
              <>
                <ChatHeader
                  active={active}
                  isClosed={isClosed}
                  authUserId={authUser?.id}
                  canTransfer={teamMembers.length > 0}
                  finishing={finishing}
                  onBack={() => setActiveId(null)}
                  onTransfer={() => setTransferOpen(true)}
                  onFinish={() => void finishAttendance()}
                  onSchedule={openSchedule}
                  onViewContact={openContactPanel}
                  pinned={pinnedIds.has(active.id)}
                  onTogglePin={() => togglePin(active.id)}
                  onRegisterContact={() => setRegisterChat(active)}
                />

                <MessageList
                  containerRef={messagesContainerRef}
                  endRef={messagesEndRef}
                  timeline={chatTimeline}
                  authUserName={authUser?.name}
                  contactName={active.nome}
                />

                <Composer
                  isClosed={isClosed}
                  messagesReady={messagesReady}
                  outsideWindow={outsideWindow}
                  utilityMode={utilityMode}
                  onUtilityModeChange={(on) => setUtilityChatId(on ? active.id : null)}
                  sendError={sendError}
                  onDismissError={() => setSendError('')}
                  sending={sending}
                  draft={draft}
                  setDraft={setDraft}
                  sendMessage={sendMessage}
                  sendNote={sendNote}
                  quickReplies={quickReplies}
                  onManageQuickReplies={() => setQuickRepliesOpen(true)}
                  onFileSelected={attachments.onFileSelected}
                  onComposerPaste={attachments.onComposerPaste}
                  recorder={recorder}
                  attachOpen={attachOpen}
                  setAttachOpen={setAttachOpen}
                />
              </>
            ) : (
              <div className="wa-empty">
                <i className="ti ti-brand-whatsapp" aria-hidden="true" />
                <p>Selecione uma conversa na lista.</p>
              </div>
            )}
          </div>
        </div>
      )}

      <NewAttendanceModal
        open={newAttendanceOpen}
        connected={waStatus === 'connected'}
        prefill={newAttendancePrefill}
        onClose={() => setNewAttendanceOpen(false)}
        onStarted={onAttendanceStarted}
      />

      <ContactPickerModal
        open={contactPickerOpen}
        contacts={contacts}
        onClose={() => setContactPickerOpen(false)}
        onPick={openNewAttendanceFromContact}
      />

      <TransferModal
        open={transferOpen}
        active={active}
        teamMembers={teamMembers}
        transferring={transferring}
        authUserId={authUser?.id}
        onClose={() => setTransferOpen(false)}
        onTransfer={(target) => void transferChat(target)}
      />

      <BulkFinishModal
        open={confirmFinishOpen}
        chats={selectedChats}
        finishing={bulkFinishing}
        onClose={() => setConfirmFinishOpen(false)}
        onConfirm={() => void finishSelected()}
      />

      <ActivityModal
        open={Boolean(schedule)}
        activity={null}
        defaults={schedule}
        members={teamMembers}
        currentUserId={authUser?.id}
        onClose={() => setSchedule(null)}
      />

      <QuickContactModal chat={registerChat} onClose={() => setRegisterChat(null)} onLinked={onContactLinked} />

      <QuickRepliesModal
        open={quickRepliesOpen}
        onClose={() => setQuickRepliesOpen(false)}
        replies={quickReplies}
        currentUserId={authUser?.id}
        isAdmin={can('whatsapp.manage')}
        onChanged={loadQuickReplies}
      />

      <BulkMessagingModal
        open={bulkMessagingOpen}
        onClose={() => setBulkMessagingOpen(false)}
        onComplete={() => loadChats()}
      />

      <EditContactModal
        open={contactPanelOpen}
        form={contactForm}
        setForm={setContactForm}
        contactId={active?.contatoId ?? null}
        onSchedule={scheduleFromContactPanel}
        onClose={() => setContactPanelOpen(false)}
        onSubmit={saveContactPanel}
      />
    </CrmLayout>
  );
};

export default WhatsApp;
