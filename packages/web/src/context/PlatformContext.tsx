import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import {
  SYSTEM_CODES,
  type AppMode,
  type AuthMeResponse,
  type GovernanceReport,
  type PresetTemplate,
  type SystemCode,
  type TenantConfig,
  type UserProfile,
} from '@omnifactory/shared';
import {
  api,
  ApiError,
  setCsrfToken,
  setUnauthorizedHandler,
  type SystemWithStats,
} from '../api/client';

export interface PlatformContextValue {
  // Auth & RBAC
  user: UserProfile | null;
  authLoading: boolean;
  permissions: string[];
  hasPermission: (perm: string) => boolean;
  appMode: AppMode;
  featureFlags: Record<string, boolean>;
  login: (username: string, password: string) => Promise<AuthMeResponse>;
  logout: () => Promise<void>;
  refreshAuth: () => Promise<void>;

  // Workspace & Systems
  config: TenantConfig | null;
  governance: GovernanceReport | null;
  presets: PresetTemplate[];
  systems: SystemWithStats[];
  activeSystems: SystemCode[];
  loading: boolean;
  saving: boolean;
  error: string | null;
  errorRequestId: string | null;
  theme: 'light' | 'dark';
  toggleTheme: () => void;
  refreshWorkspace: () => Promise<void>;
  updateSystems: (codes: SystemCode[], presetId?: string | null) => Promise<void>;
  applyPreset: (presetId: string) => Promise<void>;
  toggleSystem: (code: SystemCode) => Promise<void>;
  aiDrawerOpen: boolean;
  setAiDrawerOpen: (open: boolean) => void;
  aiDrawerPrompt: string | null;
  openAiWithPrompt: (prompt: string, focusedSystem?: SystemCode) => void;
  clearAiDrawerPrompt: () => void;
  focusedAiSystem: SystemCode | undefined;
  dataVersion: number;
  bumpDataVersion: () => void;
}

const PlatformContext = createContext<PlatformContextValue | null>(null);

const THEME_STORAGE_KEY = 'of_theme';

function getInitialTheme(): 'light' | 'dark' {
  if (typeof window === 'undefined') return 'dark';
  try {
    const saved = window.localStorage.getItem(THEME_STORAGE_KEY);
    return saved === 'light' ? 'light' : 'dark';
  } catch {
    return 'dark';
  }
}

export function PlatformProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<UserProfile | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [permissions, setPermissions] = useState<string[]>([]);
  const [appMode, setAppMode] = useState<AppMode>('demo');
  const [featureFlags, setFeatureFlags] = useState<Record<string, boolean>>({});

  const [config, setConfig] = useState<TenantConfig | null>(null);
  const [governance, setGovernance] = useState<GovernanceReport | null>(null);
  const [presets, setPresets] = useState<PresetTemplate[]>([]);
  const [systems, setSystems] = useState<SystemWithStats[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errorRequestId, setErrorRequestId] = useState<string | null>(null);
  const [theme, setTheme] = useState<'light' | 'dark'>(getInitialTheme);
  const [aiDrawerOpen, setAiDrawerOpen] = useState(false);
  const [aiDrawerPrompt, setAiDrawerPrompt] = useState<string | null>(null);
  const [focusedAiSystem, setFocusedAiSystem] = useState<SystemCode | undefined>(undefined);
  const [dataVersion, setDataVersion] = useState(0);

  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // ignore storage errors
    }
  }, [theme]);

  const toggleTheme = useCallback(() => {
    setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'));
  }, []);

  const clearSessionState = useCallback(() => {
    setUser(null);
    setPermissions([]);
    setCsrfToken(null);
    setConfig(null);
    setGovernance(null);
    setPresets([]);
    setSystems([]);
    setAiDrawerOpen(false);
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(() => {
      clearSessionState();
    });
    return () => setUnauthorizedHandler(null);
  }, [clearSessionState]);

  const refreshAuth = useCallback(async () => {
    try {
      const me = await api.getMe();
      setUser(me.user);
      setPermissions(me.permissions ?? []);
      setAppMode(me.appMode ?? 'production');
      setFeatureFlags(me.featureFlags ?? {});
    } catch {
      clearSessionState();
      // Still discover appMode for login hint safely
      try {
        const health = await api.getHealth();
        if (health.appMode === 'demo' || health.appMode === 'production') {
          setAppMode(health.appMode);
        }
      } catch {
        // default safe production mode when health unreachable
        setAppMode('production');
      }
    } finally {
      setAuthLoading(false);
    }
  }, [clearSessionState]);

  useEffect(() => {
    void refreshAuth();
  }, [refreshAuth]);

  const login = useCallback(async (username: string, password: string) => {
    const me = await api.login(username, password);
    setUser(me.user);
    setPermissions(me.permissions ?? []);
    setAppMode(me.appMode ?? 'production');
    setFeatureFlags(me.featureFlags ?? {});
    setDataVersion((v) => v + 1);
    return me;
  }, []);

  const logout = useCallback(async () => {
    try {
      await api.logout();
    } finally {
      clearSessionState();
    }
  }, [clearSessionState]);

  const hasPermission = useCallback(
    (perm: string) => {
      if (!user) return false;
      if (user.role === 'admin') return true;
      return permissions.includes(perm);
    },
    [user, permissions],
  );

  const refreshWorkspace = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    try {
      setError(null);
      setErrorRequestId(null);
      const [ws, sysList] = await Promise.all([api.getWorkspace(), api.getSystems()]);
      setConfig(ws.config);
      setGovernance(ws.governance);
      if (ws.presets) setPresets(ws.presets);
      if (ws.appMode) setAppMode(ws.appMode);
      setSystems(sysList);
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
        setErrorRequestId(err.requestId ?? null);
      } else {
        setError(err instanceof Error ? err.message : '加载工作台失败');
        setErrorRequestId(null);
      }
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    if (user) {
      void refreshWorkspace();
    }
  }, [user, refreshWorkspace, dataVersion]);

  const activeSystems = useMemo<SystemCode[]>(() => {
    return config?.selectedSystems ?? [];
  }, [config]);

  const updateSystems = useCallback(async (codes: SystemCode[], presetId?: string | null) => {
    setSaving(true);
    setError(null);
    setErrorRequestId(null);
    try {
      const ordered = SYSTEM_CODES.filter((c) => codes.includes(c));
      const res = await api.updateWorkspace({
        selectedSystems: ordered,
        activePresetId: presetId === undefined ? null : presetId,
      });
      setConfig(res.config);
      setGovernance(res.governance);
      if (res.presets) setPresets(res.presets);
      const sysList = await api.getSystems();
      setSystems(sysList);
      setDataVersion((v) => v + 1);
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
        setErrorRequestId(err.requestId ?? null);
      } else {
        setError(err instanceof Error ? err.message : '更新系统组合失败');
      }
    } finally {
      setSaving(false);
    }
  }, []);

  const applyPreset = useCallback(async (presetId: string) => {
    setSaving(true);
    setError(null);
    setErrorRequestId(null);
    try {
      const res = await api.applyPreset(presetId);
      setConfig(res.config);
      setGovernance(res.governance);
      if (res.presets) setPresets(res.presets);
      const sysList = await api.getSystems();
      setSystems(sysList);
      setDataVersion((v) => v + 1);
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
        setErrorRequestId(err.requestId ?? null);
      } else {
        setError(err instanceof Error ? err.message : '应用预设失败');
      }
    } finally {
      setSaving(false);
    }
  }, []);

  const toggleSystem = useCallback(
    async (code: SystemCode) => {
      const current = config?.selectedSystems ?? [];
      const next = current.includes(code) ? current.filter((c) => c !== code) : [...current, code];
      await updateSystems(next, null);
    },
    [config, updateSystems],
  );

  const openAiWithPrompt = useCallback((prompt: string, focusedSystem?: SystemCode) => {
    setFocusedAiSystem(focusedSystem);
    setAiDrawerPrompt(prompt);
    setAiDrawerOpen(true);
  }, []);

  const clearAiDrawerPrompt = useCallback(() => {
    setAiDrawerPrompt(null);
  }, []);

  const bumpDataVersion = useCallback(() => {
    setDataVersion((v) => v + 1);
  }, []);

  const value = useMemo<PlatformContextValue>(
    () => ({
      user,
      authLoading,
      permissions,
      hasPermission,
      appMode,
      featureFlags,
      login,
      logout,
      refreshAuth,
      config,
      governance,
      presets,
      systems,
      activeSystems,
      loading,
      saving,
      error,
      errorRequestId,
      theme,
      toggleTheme,
      refreshWorkspace,
      updateSystems,
      applyPreset,
      toggleSystem,
      aiDrawerOpen,
      setAiDrawerOpen,
      aiDrawerPrompt,
      openAiWithPrompt,
      clearAiDrawerPrompt,
      focusedAiSystem,
      dataVersion,
      bumpDataVersion,
    }),
    [
      user,
      authLoading,
      permissions,
      hasPermission,
      appMode,
      featureFlags,
      login,
      logout,
      refreshAuth,
      config,
      governance,
      presets,
      systems,
      activeSystems,
      loading,
      saving,
      error,
      errorRequestId,
      theme,
      toggleTheme,
      refreshWorkspace,
      updateSystems,
      applyPreset,
      toggleSystem,
      aiDrawerOpen,
      aiDrawerPrompt,
      openAiWithPrompt,
      clearAiDrawerPrompt,
      focusedAiSystem,
      dataVersion,
      bumpDataVersion,
    ],
  );

  return <PlatformContext.Provider value={value}>{children}</PlatformContext.Provider>;
}

export function usePlatform(): PlatformContextValue {
  const ctx = useContext(PlatformContext);
  if (!ctx) {
    throw new Error('usePlatform must be used within a PlatformProvider');
  }
  return ctx;
}
