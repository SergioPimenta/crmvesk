import type { Permission, PermissionInfo } from '../../utils/permissions';

export type Member = {
  id: number;
  name: string;
  email: string;
  role: string;
  active: boolean;
  isOwner: boolean;
  profileId: number | null;
  profileName: string;
  createdAt?: string;
  lastLoginAt?: string | null;
};

export type AccessProfile = {
  id: number;
  name: string;
  description: string;
  permissions: Permission[];
  systemKey: string | null;
  locked: boolean;
  members: number;
  pendingInvites: number;
};

export type Invite = {
  id: number;
  name: string;
  email: string;
  profileId: number | null;
  profileName: string;
  invitedByName: string;
  status: string;
  expiresAt: string;
  expired: boolean;
  createdAt?: string;
  link?: string;
};

export type TeamOverview = {
  members: Member[];
  profiles: AccessProfile[];
  workspace: { id: number; name: string };
  permissions: PermissionInfo[];
};

export type InviteResult = { invite: Invite; emailSent: boolean; emailError?: string };

export const initials = (name?: string) => {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
};

/** "agora", "há 5 min", "há 3 h", "ontem", "há 4 dias" ou a data. */
export const relativeTime = (value?: string | null) => {
  if (!value) return null;
  const date = new Date(value);
  const diff = Date.now() - date.getTime();
  if (Number.isNaN(diff)) return null;
  const min = Math.round(diff / 60000);
  if (min < 1) return 'agora';
  if (min < 60) return `há ${min} min`;
  const h = Math.round(min / 60);
  if (h < 24) return `há ${h} h`;
  const d = Math.round(h / 24);
  if (d === 1) return 'ontem';
  if (d < 30) return `há ${d} dias`;
  return date.toLocaleDateString('pt-BR', { day: '2-digit', month: 'short', year: 'numeric' });
};

/** Prazo do convite: "expira em 3 dias", "expira hoje" ou "expirado". */
export const inviteDeadline = (invite: Invite) => {
  if (invite.expired) return 'Expirado';
  const days = Math.ceil((new Date(invite.expiresAt).getTime() - Date.now()) / 86400000);
  if (days <= 1) return 'Expira hoje';
  return `Expira em ${days} dias`;
};
