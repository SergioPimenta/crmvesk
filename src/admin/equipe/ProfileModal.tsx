import { useEffect, useMemo, useState } from 'react';
import Modal from '../../components/crm/Modal';
import { api } from '../../services/api';
import type { Permission, PermissionInfo } from '../../utils/permissions';
import type { AccessProfile } from './types';

type Props = {
  open: boolean;
  /** null = novo perfil */
  profile: AccessProfile | null;
  profiles: AccessProfile[];
  catalog: PermissionInfo[];
  onClose: () => void;
  onSaved: (profile: AccessProfile) => void;
};

const ProfileModal = ({ open, profile, profiles, catalog, onClose, onSaved }: Props) => {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [perms, setPerms] = useState<Set<Permission>>(new Set());
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setName(profile?.name ?? '');
    setDescription(profile?.description ?? '');
    setPerms(new Set(profile?.permissions ?? []));
    setError('');
  }, [open, profile]);

  const groups = useMemo(() => {
    const map = new Map<string, PermissionInfo[]>();
    for (const p of catalog) map.set(p.group, [...(map.get(p.group) ?? []), p]);
    return [...map.entries()];
  }, [catalog]);

  const toggle = (key: Permission) =>
    setPerms((prev) => {
      const next = new Set(prev);
      if (next.has(key)) {
        next.delete(key);
        // Sem atender conversas, "ver todas as conversas" não faz sentido.
        if (key === 'whatsapp.access') next.delete('whatsapp.view_all');
      } else {
        next.add(key);
        if (key === 'whatsapp.view_all') next.add('whatsapp.access');
      }
      return next;
    });

  const copyFrom = (id: string) => {
    const source = profiles.find((p) => String(p.id) === id);
    if (source) setPerms(new Set(source.permissions));
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError('');
    const payload = { name: name.trim(), description: description.trim(), permissions: [...perms] };
    try {
      const saved = profile
        ? await api.put<AccessProfile>(`/users/profiles/${profile.id}`, payload)
        : await api.post<AccessProfile>('/users/profiles', payload);
      onSaved(saved);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível salvar o perfil');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      title={profile ? `Editar perfil ${profile.name}` : 'Novo perfil de acesso'}
      description="Marque o que as pessoas com este perfil podem ver e fazer. As mudanças valem na hora para todos que usam o perfil."
      onClose={onClose}
      wide
    >
      <form className="crm-form" onSubmit={submit}>
        {error ? (
          <div className="team-form-error" role="alert" style={{ gridColumn: '1 / -1' }}>
            {error}
          </div>
        ) : null}
        <div className="crm-field">
          <label htmlFor="pf_name">Nome do perfil</label>
          <input
            id="pf_name"
            required
            maxLength={60}
            placeholder="Ex.: Atendimento, SDR, Financeiro"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </div>
        {!profile ? (
          <div className="crm-field">
            <label htmlFor="pf_copy">Começar com as permissões de</label>
            <select id="pf_copy" defaultValue="" onChange={(e) => copyFrom(e.target.value)}>
              <option value="">Nenhuma (em branco)</option>
              {profiles.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </div>
        ) : (
          <div />
        )}
        <div className="crm-field" style={{ gridColumn: '1 / -1' }}>
          <label htmlFor="pf_desc">Descrição (aparece no convite)</label>
          <input
            id="pf_desc"
            maxLength={200}
            placeholder="Em uma frase, para quem é este perfil"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
        </div>

        <div className="team-perm-groups" style={{ gridColumn: '1 / -1' }}>
          {groups.map(([group, items]) => (
            <fieldset key={group} className="team-perm-group">
              <legend>{group}</legend>
              {items.map((item) => (
                <label key={item.key} className="team-perm-item">
                  <input type="checkbox" checked={perms.has(item.key)} onChange={() => toggle(item.key)} />
                  <span>
                    <strong>{item.label}</strong>
                    {item.hint ? <span>{item.hint}</span> : null}
                  </span>
                </label>
              ))}
            </fieldset>
          ))}
        </div>

        <div className="crm-form-actions" style={{ gridColumn: '1 / -1' }}>
          <span className="team-perm-count">
            {perms.size} de {catalog.length} permissões
          </span>
          <button type="button" className="crm-btn-secondary" style={{ marginLeft: 'auto' }} onClick={onClose} disabled={saving}>
            Cancelar
          </button>
          <button type="submit" className="crm-btn-primary" disabled={saving}>
            {saving ? 'Salvando…' : profile ? 'Salvar perfil' : 'Criar perfil'}
          </button>
        </div>
      </form>
    </Modal>
  );
};

export default ProfileModal;
