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
  type GovernanceReport,
  type PresetTemplate,
  type SystemCode,
  type TenantConfig,
} from '@omnifactory/shared';
import { api, type SystemWithStats } from '../api/client';

export interface PlatformContextValue {
  config: TenantConfig | null;
  governance: GovernanceReport | null;
  presets: PresetTemplate[];
  systems: SystemWithStats[];
  activeSystems: SystemCode[];
  loading: boolean;
  saving: boolean;
  error: string | null;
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

const THEME_STORAGE_KEY = 'omnifactory-theme';

function getInitialTheme(): 'light' | 'dark' {
  if (typeof window === 'undefined') return 'dark';
  const saved = window.localStorage.getItem(THEME_STORAGE_KEY);
  return saved === 'light' ? 'light' : 'dark';
}

export function PlatformProvider({ children }: { children: ReactNode }) {
  const [config, setConfig] = useState<TenantConfig | null>(null);
  const [governance, setGovernance] = useState<GovernanceReport | null>(null);
  const [presets, setPresets] = useState<PresetTemplate[]>([]);
  const [systems, setSystems] = useState<SystemWithStats[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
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
    window.localStorage.setItem(THEME_STORAGE_KEY, theme);
  }, [theme]);

  const toggleTheme = useCallback(() => {
    setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'));
  }, []);

  const refreshWorkspace = useCallback(async () => {
    try {
      setError(null);
      const [ws, sysList] = await Promise.all([api.getWorkspace(), api.getSystems()]);
      setConfig(ws.config);
      setGovernance(ws.governance);
      if (ws.presets) setPresets(ws.presets);
      setSystems(sysList);
    } catch (err) {
      setError(err instanceof Error ? err.message : '加载工作台失败');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshWorkspace();
  }, [refreshWorkspace, dataVersion]);

  const activeSystems = useMemo<SystemCode[]>(() => {
    return config?.selectedSystems ?? [];
  }, [config]);

  const updateSystems = useCallback(
    async (codes: SystemCode[], presetId?: string | null) => {
      setSaving(true);
      setError(null);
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
        setError(err instanceof Error ? err.message : '更新系统组合失败');
      } finally {
        setSaving(false);
      }
    },
    [],
  );

  const applyPreset = useCallback(async (presetId: string) => {
    setSaving(true);
    setError(null);
    try {
      const res = await api.applyPreset(presetId);
      setConfig(res.config);
      setGovernance(res.governance);
      if (res.presets) setPresets(res.presets);
      const sysList = await api.getSystems();
      setSystems(sysList);
      setDataVersion((v) => v + 1);
    } catch (err) {
      setError(err instanceof Error ? err.message : '应用预设失败');
    } finally {
      setSaving(false);
    }
  }, []);

  const toggleSystem = useCallback(
    async (code: SystemCode) => {
      const current = config?.selectedSystems ?? [];
      const next = current.includes(code)
        ? current.filter((c) => c !== code)
        : [...current, code];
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
      config,
      governance,
      presets,
      systems,
      activeSystems,
      loading,
      saving,
      error,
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
      config,
      governance,
      presets,
      systems,
      activeSystems,
      loading,
      saving,
      error,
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
