import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { api, setAuthFailureHandler, tokens, type TokenPair, type User } from "./api";

interface AuthState {
  user: User | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<void>;
  register: (
    email: string,
    password: string,
    displayName: string,
    timezone: string,
  ) => Promise<void>;
  logout: () => Promise<void>;
  updateUser: (patch: Partial<Pick<User, "display_name" | "timezone">>) => Promise<void>;
}

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setAuthFailureHandler(() => setUser(null));
  }, []);

  useEffect(() => {
    if (!tokens.access()) {
      setLoading(false);
      return;
    }
    api
      .get<User>("/api/auth/me")
      .then(setUser)
      .catch(() => tokens.clear())
      .finally(() => setLoading(false));
  }, []);

  const login = useCallback(async (email: string, password: string) => {
    const pair = await api.post<TokenPair>("/api/auth/login", { email, password });
    tokens.set(pair.access_token, pair.refresh_token);
    setUser(await api.get<User>("/api/auth/me"));
  }, []);

  const register = useCallback(
    async (email: string, password: string, displayName: string, timezone: string) => {
      const pair = await api.post<TokenPair>("/api/auth/register", {
        email,
        password,
        display_name: displayName,
        timezone,
      });
      tokens.set(pair.access_token, pair.refresh_token);
      setUser(await api.get<User>("/api/auth/me"));
    },
    [],
  );

  const logout = useCallback(async () => {
    const refresh = tokens.refresh();
    if (refresh) {
      await api.post("/api/auth/logout", { refresh_token: refresh }).catch(() => {});
    }
    tokens.clear();
    setUser(null);
  }, []);

  const updateUser = useCallback(
    async (patch: Partial<Pick<User, "display_name" | "timezone">>) => {
      setUser(await api.patch<User>("/api/auth/me", patch));
    },
    [],
  );

  const value = useMemo(
    () => ({ user, loading, login, register, logout, updateUser }),
    [user, loading, login, register, logout, updateUser],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside AuthProvider");
  return ctx;
}
