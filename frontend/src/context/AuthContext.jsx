import React, { createContext, useContext, useState, useEffect, useCallback, useRef } from "react";
import { api } from "@/lib/api";

const AuthContext = createContext(null);
const AUTH_CHECK_INTERVAL_MS = 60_000;
const LOGIN_EARLY_MS = 60_000;

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const [sessionExpired, setSessionExpired] = useState(false);
  const authenticatedRef = useRef(false);

  useEffect(() => {
    authenticatedRef.current = Boolean(user);
  }, [user]);

  const checkAuth = useCallback(async () => {
    try {
      const { data } = await api.get("/auth/me");
      setUser(data);
      setSessionExpired(false);
    } catch (error) {
      if (error.response?.status === 401) {
        const wasAuthenticated = authenticatedRef.current;
        setUser(null);
        setSessionExpired(wasAuthenticated);
      } else if (authenticatedRef.current) {
        console.error("Unable to verify the current session.", error);
      } else {
        setUser(null);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const interceptorId = api.interceptors.response.use(
      (response) => response,
      (error) => {
        const url = error.config?.url || "";
        const isAuthEndpoint = url.startsWith("/auth/");
        if (error.response?.status === 401 && authenticatedRef.current && !isAuthEndpoint) {
          setSessionExpired(true);
          setUser(null);
        }
        return Promise.reject(error);
      },
    );
    return () => api.interceptors.response.eject(interceptorId);
  }, []);

  useEffect(() => {
    // Returning from Google OAuth: let AuthCallback exchange the session first.
    if (window.location.hash?.includes("session_id=")) {
      setLoading(false);
      return;
    }
    checkAuth();
  }, [checkAuth]);

  useEffect(() => {
    if (!user) return undefined;
    const intervalId = window.setInterval(checkAuth, AUTH_CHECK_INTERVAL_MS);
    return () => window.clearInterval(intervalId);
  }, [checkAuth, user]);

  useEffect(() => {
    if (!user?.expires_at) return undefined;
    const delay = Date.parse(user.expires_at) - Date.now() - LOGIN_EARLY_MS;
    const timeoutId = window.setTimeout(() => {
      setSessionExpired(true);
      setUser(null);
    }, Math.max(0, delay));
    return () => window.clearTimeout(timeoutId);
  }, [user?.expires_at]);

  const login = async (email, password) => {
    const { data } = await api.post("/auth/login", { email, password });
    setUser(data);
    setSessionExpired(false);
    await checkAuth();
    return data;
  };

  const register = async (email, password, name) => {
    const { data } = await api.post("/auth/register", { email, password, name });
    setUser(data);
    setSessionExpired(false);
    await checkAuth();
    return data;
  };

  const logout = async () => {
    try {
      await api.post("/auth/logout");
    } catch {}
    setUser(null);
    setSessionExpired(false);
  };

  return (
    <AuthContext.Provider
      value={{ user, setUser, loading, sessionExpired, login, register, logout, checkAuth }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}
