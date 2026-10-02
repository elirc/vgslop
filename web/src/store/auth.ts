import { create } from 'zustand';
import type { AuthResponse, UserDto } from '@strata/shared';
import { api, setToken } from '../api/client';

interface AuthState {
  user: UserDto | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<void>;
  registerOrg: (body: {
    orgName: string;
    legalName: string;
    countryCode: string;
    name: string;
    email: string;
    password: string;
  }) => Promise<void>;
  loadMe: () => Promise<void>;
  logout: () => void;
}

export const useAuth = create<AuthState>((set) => ({
  user: null,
  loading: true,
  login: async (email, password) => {
    const res = await api.post<AuthResponse>('/auth/login', { email, password });
    setToken(res.token);
    set({ user: res.user });
  },
  registerOrg: async (body) => {
    const res = await api.post<AuthResponse>('/auth/register-org', body);
    setToken(res.token);
    set({ user: res.user });
  },
  loadMe: async () => {
    try {
      const user = await api.get<UserDto>('/auth/me');
      set({ user, loading: false });
    } catch {
      setToken(null);
      set({ user: null, loading: false });
    }
  },
  logout: () => {
    setToken(null);
    set({ user: null });
  },
}));
