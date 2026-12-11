import { useCallback, useEffect, useMemo, useState } from 'react';
import { Navigate } from 'react-router-dom';
import CrmLayout from '../components/crm/CrmLayout';
import Modal from '../components/crm/Modal';
import { useAuth } from '../contexts/AuthContext';
import { api } from '../services/api';
import InviteModal from './equipe/InviteModal';
import ProfileModal from './equipe/ProfileModal';
import RemoveMemberModal from './equipe/RemoveMemberModal';
import CopyButton from './equipe/CopyButton';
import {
  initials,
  inviteDeadline,
  relativeTime,
  type AccessProfile,
  type Invite,
  type InviteResult,
  type Member,
  type TeamOverview,
} from './equipe/types';

type Tab = 'pessoas' | 'perfis';

const sortMembers = (list: Member[]) =>
  [...list].sort((a, b) => {
    if (a.isOwner !== b.isOwner) return a.isOwner ? -1 : 1;
    if (a.active !== b.active) return a.active ? -1 : 1;
    return a.name.localeCompare(b.name, 'pt-BR');
  });

const Equipe = () => {
  const { user, can, refreshUser } = useAuth();
  const [tab, setTab] = useState<Tab>('pessoas');
  const [data, setData] = useState<TeamOverview | null>(null);
  const [invites, setInvites] = useState<Invite[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [query, setQuery] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);

  const [inviteOpen, setInviteOpen] = useState(false);
  const [profileModal, setProfileModal] = useState<{ open: boolean; profile: AccessProfile | null }>({ open: false, profile: null });
  const [removing, setRemoving] = useState<Member | null>(null);
  const [renameOpen, setRenameOpen] = useState(false);
  const [companyName, setCompanyName] = useState('');

  const allowed = can('team.manage');

  const load = useCallback(async () => {
    setError('');
    try {
      const [overview, inviteList] = await Promise.all([
        api.get<TeamOverview>('/users/overview'),
        api.get<Invite[]>('/invites'),
      ]);
      setData({ ...overview, members: sortMembers(overview.members) });
      setInvites(inviteList);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível carregar a equipe');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (allowed) void load();
  }, [allowed, load]);

  useEffect(() => {
    if (!notice) return undefined;
    const t = window.setTimeout(() => setNotice(''), 5000);
    return () => window.clearTimeout(t);
  }, [notice]);

  const members = useMemo(() => data?.members ?? [], [data]);
  const profiles = useMemo(() => data?.profiles ?? [], [data]);
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return members;
    return members.filter((m) => `${m.name} ${m.email} ${m.profileName}`.toLowerCase().includes(q));
  }, [members, query]);

  const activeCount = members.filter((m) => m.active).length;

  const run = async (key: string, fn: () => Promise<void>) => {
    setBusyId(key);
    setError('');
    try {
      await fn();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Algo deu errado');
    } finally {
      setBusyId(null);
    }
  };

  const replaceMember = (updated: Member) =>
    setData((d) => (d ? { ...d, members: sortMembers(d.members.map((m) => (m.id === updated.id ? updated : m))) } : d));

  const reloadProfiles = async () => {
    const res = await api.get<{ profiles: AccessProfile[] }>('/users/profiles');
    setData((d) => (d ? { ...d, profiles: res.profiles } : d));
  };

  const changeProfile = (member: Member, profileId: number) => {
    const target = profiles.find((p) => p.id === profileId);
    if (!target) return;
    if (member.id === user?.id && !target.permissions.includes('team.manage')) {
      const ok = window.confirm(
        `Com o perfil ${target.name} você deixa de gerenciar a equipe e sai desta tela. Continuar?`
      );
      if (!ok) return;
    }
    void run(`m${member.id}`, async () => {
      const updated = await api.put<Member>(`/users/${member.id}`, { profileId });
      replaceMember(updated);
      await reloadProfiles();
      setNotice(`${member.name} agora tem o perfil ${updated.profileName}.`);
      if (member.id === user?.id) await refreshUser();
    });
  };

  const setActive = (member: Member, active: boolean) =>
    run(`m${member.id}`, async () => {
      const updated = await api.patch<Member>(`/users/${member.id}/active`, { active });
      replaceMember(updated);
      setNotice(active ? `${member.name} voltou a ter acesso.` : `Acesso de ${member.name} desativado.`);
    });

  const sendReset = (member: Member) =>
    run(`m${member.id}`, async () => {
      await api.post(`/users/${member.id}/password-reset`);
      setNotice(`Link para criar nova senha enviado para ${member.email}.`);
    });

  const resendInvite = (invite: Invite) =>
    run(`i${invite.id}`, async () => {
      const res = await api.post<InviteResult>(`/invites/${invite.id}/resend`);
      setInvites((list) => list.map((i) => (i.id === invite.id ? res.invite : i)));
      setNotice(
        res.emailSent
          ? `Convite reenviado para ${invite.email}. O link anterior deixou de valer.`
          : `Link renovado, mas o e-mail não saiu. Copie o link e envie para ${invite.name}.`
      );
    });

  const cancelInvite = (invite: Invite) => {
    if (!window.confirm(`Cancelar o convite de ${invite.name}? O link deixa de funcionar.`)) return;
    void run(`i${invite.id}`, async () => {
      await api.delete(`/invites/${invite.id}`);
      setInvites((list) => list.filter((i) => i.id !== invite.id));
      await reloadProfiles();
    });
  };

  const deleteProfile = (profile: AccessProfile) => {
    if (!window.confirm(`Excluir o perfil ${profile.name}?`)) return;
    void run(`p${profile.id}`, async () => {
      await api.delete(`/users/profiles/${profile.id}`);
      await reloadProfiles();
      setNotice(`Perfil ${profile.name} excluído.`);
    });
  };

  const saveCompany = (e: React.FormEvent) => {
    e.preventDefault();
    void run('company', async () => {
      const ws = await api.put<{ id: number; name: string }>('/users/workspace', { name: companyName });
      setData((d) => (d ? { ...d, workspace: ws } : d));
      setRenameOpen(false);
      await refreshUser();
    });
  };

  if (!allowed) return <Navigate to="/admin" replace />;

  const workspaceName = data?.workspace.name || user?.accountName || '';

  return (
    <CrmLayout>
      <div className="crm-page-header">
        <div>
          <h1 className="crm-page-title">Equipe</h1>
          <div className="crm-page-sub team-company">
            <span>
              {workspaceName || 'Sua empresa'} · {activeCount} {activeCount === 1 ? 'pessoa ativa' : 'pessoas ativas'}
            </span>
            <button
              type="button"
              className="team-link-btn"
              onClick={() => {
                setCompanyName(workspaceName);
                setRenameOpen(true);
              }}
            >
              Renomear empresa
            </button>
          </div>
        </div>
        <div className="crm-page-actions">
          {tab === 'perfis' ? (
            <button type="button" className="crm-btn-secondary" onClick={() => setProfileModal({ open: true, profile: null })}>
              <i className="ti ti-shield-plus" aria-hidden="true" />
              Novo perfil
            </button>
          ) : null}
          <button type="button" className="crm-btn-primary" onClick={() => setInviteOpen(true)} disabled={!data}>
            <i className="ti ti-user-plus" aria-hidden="true" />
            Convidar pessoa
          </button>
        </div>
      </div>

      <div className="crm-tabs" role="tablist" aria-label="Seções da equipe">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'pessoas'}
          className={`crm-tab${tab === 'pessoas' ? ' active' : ''}`}
          onClick={() => setTab('pessoas')}
        >
          Pessoas <span className="team-tab-count">{members.length + invites.length}</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'perfis'}
          className={`crm-tab${tab === 'perfis' ? ' active' : ''}`}
          onClick={() => setTab('perfis')}
        >
          Perfis de acesso <span className="team-tab-count">{profiles.length}</span>
        </button>
      </div>

      {notice ? (
        <div className="team-notice" role="status">
          <i className="ti ti-circle-check" aria-hidden="true" />
          {notice}
        </div>
      ) : null}
      {error ? (
        <div className="team-form-error" role="alert">
          {error}
        </div>
      ) : null}

      {loading ? (
        <div className="kanban-empty" style={{ padding: 24 }}>
          Carregando equipe…
        </div>
      ) : tab === 'pessoas' ? (
        <>
          {invites.length > 0 ? (
            <section className="crm-card team-section" aria-label="Convites pendentes">
              <div className="team-section-head">
                <h2>Convites pendentes</h2>
                <span>Ainda não criaram a senha</span>
              </div>
              <ul className="team-list">
                {invites.map((inv) => (
                  <li key={inv.id} className="team-row">
                    <span className="team-avatar pending" aria-hidden="true">
                      <i className="ti ti-mail" />
                    </span>
                    <div className="team-person">
                      <strong>{inv.name}</strong>
                      <span>{inv.email}</span>
                    </div>
                    <span className="team-profile-pill">{inv.profileName}</span>
                    <span className={`team-meta${inv.expired ? ' danger' : ''}`}>{inviteDeadline(inv)}</span>
                    <div className="crm-row-actions">
                      {inv.link && !inv.expired ? <CopyButton text={inv.link} label="Copiar link" compact /> : null}
                      <button
                        type="button"
                        className="crm-action-btn"
                        onClick={() => void resendInvite(inv)}
                        disabled={busyId === `i${inv.id}`}
                      >
                        <i className="ti ti-refresh" aria-hidden="true" />
                        {inv.expired ? 'Renovar' : 'Reenviar'}
                      </button>
                      <button
                        type="button"
                        className="crm-action-btn crm-action-btn-danger"
                        onClick={() => cancelInvite(inv)}
                        disabled={busyId === `i${inv.id}`}
                        aria-label={`Cancelar convite de ${inv.name}`}
                        title="Cancelar convite"
                      >
                        <i className="ti ti-x" aria-hidden="true" />
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          <section className="crm-card team-section" aria-label="Pessoas da equipe">
            <div className="team-section-head">
              <h2>Pessoas</h2>
              <div className="crm-inline-search" role="search">
                <i className="ti ti-search si" aria-hidden="true" />
                <input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Buscar por nome, e-mail ou perfil"
                  aria-label="Buscar pessoas"
                />
              </div>
            </div>
            <ul className="team-list">
              {filtered.map((m) => {
                const isSelf = m.id === user?.id;
                const busy = busyId === `m${m.id}`;
                const seen = relativeTime(m.lastLoginAt);
                return (
                  <li key={m.id} className={`team-row${m.active ? '' : ' inactive'}`}>
                    <span className="team-avatar" aria-hidden="true">
                      {initials(m.name)}
                    </span>
                    <div className="team-person">
                      <strong>
                        {m.name}
                        {isSelf ? <span className="team-tag">Você</span> : null}
                        {m.isOwner ? <span className="team-tag owner">Dono da conta</span> : null}
                        {!m.active ? <span className="team-tag off">Desativado</span> : null}
                      </strong>
                      <span>{m.email}</span>
                    </div>
                    <div className="team-profile-select">
                      <select
                        aria-label={`Perfil de acesso de ${m.name}`}
                        value={m.profileId ?? ''}
                        disabled={m.isOwner || busy || !m.active}
                        title={m.isOwner ? 'O dono da conta é sempre Administrador' : undefined}
                        onChange={(e) => changeProfile(m, Number(e.target.value))}
                      >
                        {m.profileId == null ? <option value="">{m.profileName}</option> : null}
                        {profiles.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <span className="team-meta" title={m.lastLoginAt ? new Date(m.lastLoginAt).toLocaleString('pt-BR') : undefined}>
                      {seen ? `Último acesso ${seen}` : 'Sem acesso registrado'}
                    </span>
                    <div className="crm-row-actions">
                      {!m.isOwner && !isSelf ? (
                        <>
                          {m.active ? (
                            <button
                              type="button"
                              className="crm-action-btn"
                              onClick={() => void sendReset(m)}
                              disabled={busy}
                              title="Enviar por e-mail um link para criar nova senha"
                            >
                              <i className="ti ti-key" aria-hidden="true" />
                              Senha
                            </button>
                          ) : null}
                          <button
                            type="button"
                            className="crm-action-btn"
                            onClick={() => void setActive(m, !m.active)}
                            disabled={busy}
                          >
                            <i className={`ti ${m.active ? 'ti-lock' : 'ti-lock-open'}`} aria-hidden="true" />
                            {m.active ? 'Desativar' : 'Reativar'}
                          </button>
                          <button
                            type="button"
                            className="crm-action-btn crm-action-btn-danger"
                            onClick={() => setRemoving(m)}
                            disabled={busy}
                            aria-label={`Remover ${m.name} da equipe`}
                            title="Remover da equipe"
                          >
                            <i className="ti ti-trash" aria-hidden="true" />
                          </button>
                        </>
                      ) : null}
                    </div>
                  </li>
                );
              })}
              {filtered.length === 0 ? <li className="team-empty">Ninguém encontrado com essa busca.</li> : null}
            </ul>
            {members.length === 1 && invites.length === 0 && !query ? (
              <div className="team-empty-cta">
                <i className="ti ti-users-plus" aria-hidden="true" />
                <div>
                  <strong>Só você por aqui</strong>
                  <span>Convide vendedores e atendentes. Cada um entra com o perfil de acesso que você escolher.</span>
                </div>
                <button type="button" className="crm-btn-primary" onClick={() => setInviteOpen(true)}>
                  Convidar pessoa
                </button>
              </div>
            ) : null}
          </section>
        </>
      ) : (
        <div className="team-profiles">
          {profiles.map((p) => {
            const granted = new Set(p.permissions);
            return (
              <article key={p.id} className="crm-card team-profile-card">
                <header>
                  <div>
                    <h2>
                      {p.name}
                      {p.locked ? <i className="ti ti-lock" aria-label="Perfil fixo" title="Perfil fixo: acesso total" /> : null}
                    </h2>
                    <p>{p.description || 'Sem descrição'}</p>
                  </div>
                  <span className="team-meta">
                    {p.members} {p.members === 1 ? 'pessoa' : 'pessoas'}
                    {p.pendingInvites ? ` + ${p.pendingInvites} convite${p.pendingInvites > 1 ? 's' : ''}` : ''}
                  </span>
                </header>
                <ul className="team-perm-summary">
                  {(data?.permissions ?? []).map((perm) => (
                    <li key={perm.key} className={granted.has(perm.key) ? 'on' : 'off'}>
                      <i className={`ti ${granted.has(perm.key) ? 'ti-check' : 'ti-minus'}`} aria-hidden="true" />
                      <span>{perm.label}</span>
                      <span className="sr-only">{granted.has(perm.key) ? 'permitido' : 'não permitido'}</span>
                    </li>
                  ))}
                </ul>
                <footer>
                  {p.locked ? (
                    <span className="team-meta">Perfil fixo com acesso total</span>
                  ) : (
                    <>
                      <button type="button" className="crm-action-btn" onClick={() => setProfileModal({ open: true, profile: p })}>
                        <i className="ti ti-pencil" aria-hidden="true" />
                        Editar
                      </button>
                      <button
                        type="button"
                        className="crm-action-btn crm-action-btn-danger"
                        onClick={() => deleteProfile(p)}
                        disabled={busyId === `p${p.id}` || p.members > 0 || p.pendingInvites > 0}
                        title={p.members > 0 || p.pendingInvites > 0 ? 'Troque o perfil de quem usa este antes de excluir' : 'Excluir perfil'}
                      >
                        <i className="ti ti-trash" aria-hidden="true" />
                        Excluir
                      </button>
                    </>
                  )}
                </footer>
              </article>
            );
          })}
        </div>
      )}

      <InviteModal
        open={inviteOpen}
        profiles={profiles}
        workspaceName={workspaceName}
        onClose={() => setInviteOpen(false)}
        onInvited={(res) => {
          setInvites((list) => [res.invite, ...list.filter((i) => i.email !== res.invite.email)]);
          void reloadProfiles();
        }}
      />

      <ProfileModal
        open={profileModal.open}
        profile={profileModal.profile}
        profiles={profiles}
        catalog={data?.permissions ?? []}
        onClose={() => setProfileModal({ open: false, profile: null })}
        onSaved={(saved) => {
          setProfileModal({ open: false, profile: null });
          void reloadProfiles();
          setNotice(profileModal.profile ? `Perfil ${saved.name} atualizado.` : `Perfil ${saved.name} criado.`);
          void refreshUser();
        }}
      />

      <RemoveMemberModal
        member={removing}
        members={members}
        currentUserId={user?.id}
        onClose={() => setRemoving(null)}
        onRemoved={(m) => {
          setRemoving(null);
          setData((d) => (d ? { ...d, members: d.members.filter((x) => x.id !== m.id) } : d));
          void reloadProfiles();
          setNotice(`${m.name} foi removido da equipe.`);
        }}
        onDeactivate={(m) => {
          setRemoving(null);
          void setActive(m, false);
        }}
      />

      <Modal open={renameOpen} title="Nome da empresa" description="Aparece nos convites e no menu de todos da equipe." onClose={() => setRenameOpen(false)}>
        <form className="crm-form" onSubmit={saveCompany}>
          <div className="crm-field" style={{ gridColumn: '1 / -1' }}>
            <label htmlFor="ws_name">Nome</label>
            <input id="ws_name" required maxLength={120} value={companyName} onChange={(e) => setCompanyName(e.target.value)} />
          </div>
          <div className="crm-form-actions" style={{ gridColumn: '1 / -1' }}>
            <button type="button" className="crm-btn-secondary" onClick={() => setRenameOpen(false)}>
              Cancelar
            </button>
            <button type="submit" className="crm-btn-primary" style={{ marginLeft: 'auto' }} disabled={busyId === 'company'}>
              Salvar
            </button>
          </div>
        </form>
      </Modal>
    </CrmLayout>
  );
};

export default Equipe;
