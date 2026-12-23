import { createContext, useContext, useEffect, useState, useCallback, ReactNode } from "react";
import { useGetMe, useLogin, useLogout } from "@workspace/api-client-react";
import type { LoginInput, User } from "@workspace/api-client-react";
import { useLocation } from "wouter";

interface AuthContextType {
  user: User | null;
  token: string | null;
  login: (data: LoginInput) => Promise<void>;
  logout: () => Promise<void>;
  refreshToken: (newToken: string) => void;
  isLoading: boolean;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

// Decode the exp claim from a JWT without a library (base64 decode only).
function getTokenExpiry(token: string): number | null {
  try {
    const payload = JSON.parse(atob(token.split(".")[1]));
    return typeof payload.exp === "number" ? payload.exp * 1000 : null;
  } catch {
    return null;
  }
}

function isTokenExpired(token: string): boolean {
  const exp = getTokenExpiry(token);
  return exp !== null && Date.now() >= exp;
}

// speed (fix-speed-2, owner 2026-12-23): the last /auth/me answer for this sign-in, shown at once on a full page load
// while the fresh one is fetched; the server still checks every call, and when the fresh answer removes a page its
// guard closes it at once. Tied to the token (its signature part), so another sign-in never sees it.
const ME_CACHE = "lhc_me";
const tokenTag = (t: string) => t.slice(-24);
function cachedMe(token: string | null): User | undefined {
  if (!token) return undefined;
  try { const c = JSON.parse(localStorage.getItem(ME_CACHE) ?? "null"); return c && c.t === tokenTag(token) ? c.user : undefined; } catch { return undefined; }
}

function getValidToken(): string | null {
  const stored = localStorage.getItem("lhc_token");
  if (!stored || isTokenExpired(stored)) {
    if (stored) localStorage.removeItem("lhc_token");
    return null;
  }
  return stored;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [token, setToken] = useState<string | null>(getValidToken);
  const [, setLocation] = useLocation();

  const { data: user, isLoading: isUserLoading, isError, error: meError, dataUpdatedAt: meAt } = useGetMe({
    query: {
      queryKey: ["auth", "me"],
      enabled: !!token,
      retry: false,
      initialData: () => cachedMe(token) as any,
      initialDataUpdatedAt: 0, // always stale: the real answer is fetched straight away
      // page access: the menu follows the admin's grid within a minute (the API applies a change at once)
      refetchInterval: 60_000,
      refetchOnWindowFocus: true,
    },
  });

  // keep the last real answer (not the cached copy itself) for the next full page load
  useEffect(() => {
    if (token && user && meAt > 0) try { localStorage.setItem(ME_CACHE, JSON.stringify({ t: tokenTag(token), user })); } catch { /* storage full: no cache */ }
  }, [token, user, meAt]);

  const loginMutation = useLogin();
  const logoutMutation = useLogout();

  const doLogout = useCallback(async (silent = false) => {
    if (!silent) {
      try { await logoutMutation.mutateAsync(); } catch { /* ignore */ }
    }
    localStorage.removeItem("lhc_token");
    localStorage.removeItem(ME_CACHE);
    setToken(null);
    setLocation("/login");
  }, [logoutMutation, setLocation]);

  // If the token is rejected by the server (e.g. invalidated by a password
  // change), log out immediately instead of leaving the app in a broken
  // half-authenticated state with a stale token and no user data.
  useEffect(() => {
    // audit 2026-11-29: only a rejected session logs out (401). A busy server (429), a restart during a deploy or a
    // network blip used to log everyone out; those now retry on the next check.
    const status = (meError as any)?.status ?? (meError as any)?.response?.status;
    if (isError && token && status === 401) {
      const d = (meError as any)?.data; // Build 14: a switched-off role says why on the sign-in page
      if (d?.roleOff && d.error) sessionStorage.setItem("lhc_signin_note", String(d.error));
      doLogout(true);
    }
  }, [isError, token, doLogout, meError]);

  const login = async (data: LoginInput) => {
    const result = await loginMutation.mutateAsync({ data });
    localStorage.setItem("lhc_token", result.token);
    setToken(result.token);
    // step 8 (answer 1): the admin (owner) starts on the Owner page; everyone else on the Dashboard
    setLocation((result as any)?.user?.role === "admin" ? "/owner" : "/dashboard");
  };

  const logout = () => doLogout(false);

  // Called after the logged-in user changes their own password. The backend
  // increments tokenVersion (invalidating the old token) and returns a fresh
  // one in the same response — this swaps it in without forcing a re-login.
  const refreshToken = (newToken: string) => {
    localStorage.setItem("lhc_token", newToken);
    setToken(newToken);
  };

  // Check token expiry every 60 s so the session auto-expires in the browser
  // without needing a page reload.
  useEffect(() => {
    if (!token) return;
    const check = () => {
      if (isTokenExpired(token)) doLogout(true);
    };
    check(); // run immediately in case token was already expired
    const interval = setInterval(check, 60_000);
    return () => clearInterval(interval);
  }, [token, doLogout]);

  useEffect(() => {
    if (!token && window.location.pathname !== "/login" && !window.location.pathname.startsWith("/order/")) {
      setLocation("/login");
    }
  }, [token, setLocation]);

  return (
    <AuthContext.Provider value={{ user: user ?? null, token, login, logout, refreshToken, isLoading: isUserLoading }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error("useAuth must be used within an AuthProvider");
  }
  return context;
}
