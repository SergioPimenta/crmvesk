import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { api } from '../services/api';
import { ALL_PERMISSIONS, MEMBER_PERMISSIONS, type Permission } from '../utils/permissions';

export interface User {
  id: number;
  email: string;
  name: string;
  role: string;
  accountId?: number;
  accountName?: string;
  isOwner?: boolean;
  profileId?: number | null;
  profileName?: string;
  permissions?: Permission[];
}

export type Session = { token: string; user: User };

interface AuthContextType {
  user: User | null;
  token: string | null;
  login: (token: string, userData: User) => void;
  logout: () => void;
  /** Recarrega nome, empresa e permissões (ex.: depois de editar o próprio perfil). */
  refreshUser: () => Promise<void>;
  updateUser: (user: User) => void;
  can: (permission: Permission) => boolean;
  loading: boolean;
}

const AuthContext = createContext<AuthContextType>({} as AuthContextType);

const roleFromToken = (token: string): string | null => {
  try {
    const payload = JSON.parse(atob(token.split('.')[1])) as { role?: string };
    return payload.role ?? null;
  } catch {
    return null;
  }
};

const mergeUserRole = (user: User | null, token: string | null): User | null => {
  if (!user) return null;
  if (user.role) return user;
  const role = token ? roleFromToken(token) : null;
  return role ? { ...user, role } : user;
};

const permissionsOf = (user: User | null): Permission[] => {
  if (!user) return [];
  if (Array.isArray(user.permissions)) return user.permissions;
  return user.role === 'admin' ? ALL_PERMISSIONS : MEMBER_PERMISSIONS;
};

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<User | null>(null);
  const [token, setToken] = useState<string | null>(localStorage.getItem('token'));
  const [loading, setLoading] = useState(true);

  const updateUser = useCallback((next: User) => {
    setUser(next);
    localStorage.setItem('user', JSON.stringify(next));
  }, []);

  const refreshUser = useCallback(async () => {
    const me = await api.get<User>('/auth/me');
    updateUser(me);
  }, [updateUser]);

  useEffect(() => {
    const init = async () => {
      const storedToken = localStorage.getItem('token');
      const storedUserRaw = localStorage.getItem('user');

      let storedUser: User | null = null;
      if (storedUserRaw) {
        try {
          storedUser = JSON.parse(storedUserRaw) as User;
        } catch {
          storedUser = null;
        }
      }

      if (storedUser) {
        setUser(mergeUserRole(storedUser, storedToken));
      }

      if (storedToken) {
        try {
          const me = await api.get<User>('/auth/me');
          setUser(me);
          localStorage.setItem('user', JSON.stringify(me));
        } catch {
          if (storedUser) {
            setUser(mergeUserRole(storedUser, storedToken));
          }
        }
      }

      setLoading(false);
    };

    void init();
  }, []);

  // Permissões e perfil podem mudar enquanto a pessoa usa o sistema (o admin trocou o perfil dela).
  useEffect(() => {
    if (!token) return undefined;
    const onVisible = () => {
      if (document.visibilityState === 'visible') void refreshUser().catch(() => {});
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [token, refreshUser]);

  const login = (newToken: string, userData: User) => {
    const normalized = mergeUserRole(userData, newToken) ?? userData;
    setToken(newToken);
    setUser(normalized);
    localStorage.setItem('token', newToken);
    localStorage.setItem('user', JSON.stringify(normalized));
  };

  const logout = () => {
    setToken(null);
    setUser(null);
    localStorage.removeItem('token');
    localStorage.removeItem('user');
  };

  const can = useCallback((permission: Permission) => permissionsOf(user).includes(permission), [user]);

  return (
    <AuthContext.Provider value={{ user, token, login, logout, refreshUser, updateUser, can, loading }}>
      {!loading && children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => useContext(AuthContext);
