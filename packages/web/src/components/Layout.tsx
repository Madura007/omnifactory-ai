import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import {
  Activity,
  Bot,
  ChevronDown,
  ChevronRight,
  Cpu,
  FileText,
  GitBranch,
  Layers,
  LayoutDashboard,
  LogOut,
  Menu,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Settings2,
  ShieldCheck,
  Sparkles,
  Sun,
  X,
} from 'lucide-react';
import { ROLE_LABELS, SYSTEM_GROUPS, type SystemGroup } from '@omnifactory/shared';
import { usePlatform } from '../context/PlatformContext';
import { AiDrawer } from './AiDrawer';

const GROUP_ORDER: SystemGroup[] = ['planning', 'commercial', 'shopfloor', 'logistics', 'quality'];

const PRIMARY_NAV = [
  { to: '/', label: '控制塔 Dashboard', icon: LayoutDashboard, matchExact: true },
  { to: '/composer', label: '系统编排器 Composer', icon: Layers },
  { to: '/ai', label: 'AI 指挥中心', icon: Bot },
  { to: '/integration', label: '集成与追溯', icon: GitBranch },
  { to: '/blueprint', label: '商业蓝图与交付', icon: FileText },
];

export function Layout({ children }: { children: ReactNode }) {
  const {
    user,
    appMode,
    logout,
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
    aiDrawerOpen,
    setAiDrawerOpen,
  } = usePlatform();
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [openGroups, setOpenGroups] = useState<Record<SystemGroup, boolean>>({
    planning: true,
    commercial: true,
    shopfloor: true,
    logistics: true,
    quality: true,
  });
  const location = useLocation();
  const navigate = useNavigate();

  // Cmd/Ctrl+K shortcut to open global AI Drawer
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setAiDrawerOpen(!aiDrawerOpen);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [aiDrawerOpen, setAiDrawerOpen]);

  // Close mobile drawer on route change
  useEffect(() => {
    setMobileOpen(false);
  }, [location.pathname]);

  const activePreset = useMemo(() => {
    if (!config?.activePresetId) return null;
    return presets.find((p) => p.id === config.activePresetId) ?? null;
  }, [config?.activePresetId, presets]);

  const enabledSystemsByGroup = useMemo(() => {
    const set = new Set(activeSystems);
    const map: Record<SystemGroup, typeof systems> = {
      planning: [],
      commercial: [],
      shopfloor: [],
      logistics: [],
      quality: [],
    };
    for (const sys of systems) {
      if (set.has(sys.code)) {
        map[sys.group].push(sys);
      }
    }
    return map;
  }, [systems, activeSystems]);

  const maturity = governance?.maturityScore ?? 0;
  const maturityTone =
    maturity >= 80
      ? 'text-emerald-600 dark:text-emerald-400 border-emerald-500/30 bg-emerald-500/10'
      : maturity >= 55
        ? 'text-amber-600 dark:text-amber-400 border-amber-500/30 bg-amber-500/10'
        : 'text-rose-600 dark:text-rose-400 border-rose-500/30 bg-rose-500/10';

  const warningCount =
    governance?.warnings.filter((w) => w.severity === 'critical' || w.severity === 'warning')
      .length ?? 0;

  const isAdmin = user?.role === 'admin';
  const navItems = useMemo(
    () =>
      isAdmin
        ? [...PRIMARY_NAV, { to: '/admin', label: '运维后台 Admin', icon: Settings2 }]
        : PRIMARY_NAV,
    [isAdmin],
  );

  const toggleGroup = (g: SystemGroup) => {
    setOpenGroups((prev) => ({ ...prev, [g]: !prev[g] }));
  };

  const handleLogout = async () => {
    await logout();
    navigate('/login', { replace: true });
  };

  const renderSidebarContent = (isCompact: boolean) => (
    <div className="flex h-full flex-col">
      {/* Brand header */}
      <div className="flex h-14 items-center justify-between border-b border-[var(--of-border)] px-3.5">
        <button
          type="button"
          onClick={() => navigate('/')}
          className="flex min-w-0 items-center gap-2.5 text-left"
        >
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-cyan-500/40 bg-cyan-500/15 text-sky-600 dark:text-cyan-400">
            <Cpu className="h-4 w-4" />
          </div>
          {!isCompact && (
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="truncate text-sm font-semibold tracking-tight text-[var(--of-text)]">
                  OmniFactory AI
                </span>
              </div>
              <div className="truncate text-[10px] font-medium text-[var(--of-text-dim)]">
                模块化工业操作系统
              </div>
            </div>
          )}
        </button>
        {!isCompact && (
          <button
            type="button"
            onClick={() => setCollapsed(true)}
            className="hidden rounded-md p-1 text-[var(--of-text-dim)] transition-colors hover:bg-[var(--of-surface-elevated)] hover:text-[var(--of-text)] lg:flex"
            title="收起侧栏"
          >
            <PanelLeftClose className="h-4 w-4" />
          </button>
        )}
        <button
          type="button"
          onClick={() => setMobileOpen(false)}
          className="rounded-md p-1 text-[var(--of-text-dim)] hover:text-[var(--of-text)] lg:hidden"
          title="关闭菜单"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Expand button when collapsed */}
      {isCompact && (
        <div className="flex justify-center border-b border-[var(--of-border)] py-2">
          <button
            type="button"
            onClick={() => setCollapsed(false)}
            className="rounded-md p-1.5 text-[var(--of-text-dim)] hover:bg-[var(--of-surface-elevated)] hover:text-[var(--of-text)]"
            title="展开侧栏"
          >
            <PanelLeftOpen className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Scrollable navigation */}
      <div className="flex-1 overflow-y-auto px-2.5 py-3">
        {/* Primary nav */}
        <nav className="space-y-0.5">
          {navItems.map((item) => {
            const Icon = item.icon;
            const isActive = item.matchExact
              ? location.pathname === '/' || location.pathname === '/dashboard'
              : location.pathname.startsWith(item.to);
            return (
              <NavLink
                key={item.to}
                to={item.to}
                title={isCompact ? item.label : undefined}
                className={`group flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-[13px] font-medium transition-colors ${
                  isActive
                    ? 'border border-[var(--of-accent-border)] bg-[var(--of-accent-soft)] text-sky-700 dark:text-cyan-300'
                    : 'border border-transparent text-[var(--of-text-muted)] hover:bg-[var(--of-surface-elevated)] hover:text-[var(--of-text)]'
                } ${isCompact ? 'justify-center px-0' : ''}`}
              >
                <Icon className="h-4 w-4 shrink-0" />
                {!isCompact && <span className="truncate">{item.label}</span>}
              </NavLink>
            );
          })}
        </nav>

        {/* Active Systems section */}
        <div className="mt-5 border-t border-[var(--of-border)] pt-3.5">
          {!isCompact ? (
            <div className="mb-2 flex items-center justify-between px-2">
              <span className="text-[11px] font-semibold tracking-wider text-[var(--of-text-dim)] uppercase">
                已启用工作台
              </span>
              <span className="tabular-nums rounded-full border border-[var(--of-border-strong)] bg-[var(--of-surface-elevated)] px-1.5 py-0.5 font-mono text-[10px] font-medium text-[var(--of-text-muted)]">
                {activeSystems.length}/16
              </span>
            </div>
          ) : (
            <div className="mb-2 flex justify-center">
              <span
                className="tabular-nums rounded border border-[var(--of-border-strong)] px-1 py-0.5 font-mono text-[9px] text-[var(--of-text-dim)]"
                title={`已启用 ${activeSystems.length}/16 套系统`}
              >
                {activeSystems.length}
              </span>
            </div>
          )}

          {activeSystems.length === 0 ? (
            !isCompact && (
              <div className="rounded-lg border border-dashed border-[var(--of-border-strong)] p-3 text-center text-xs text-[var(--of-text-dim)]">
                尚未启用任何系统，前往
                <NavLink
                  to="/composer"
                  className="mx-1 font-medium text-sky-600 underline dark:text-cyan-400"
                >
                  编排器
                </NavLink>
                选择组合
              </div>
            )
          ) : (
            <div className="space-y-1.5">
              {GROUP_ORDER.map((groupKey) => {
                const items = enabledSystemsByGroup[groupKey];
                if (!items || items.length === 0) return null;
                const groupMeta = SYSTEM_GROUPS[groupKey];
                const isOpen = openGroups[groupKey];

                if (isCompact) {
                  return (
                    <div key={groupKey} className="space-y-0.5">
                      {items.map((sys) => {
                        const isActive = location.pathname === `/systems/${sys.code}`;
                        return (
                          <NavLink
                            key={sys.code}
                            to={`/systems/${sys.code}`}
                            title={`${sys.code} · ${sys.name}`}
                            className={`flex items-center justify-center rounded-md py-1.5 font-mono text-[10px] font-semibold transition-colors ${
                              isActive
                                ? 'bg-[var(--of-accent-soft)] text-sky-700 ring-1 ring-[var(--of-accent-border)] dark:text-cyan-300'
                                : 'text-[var(--of-text-muted)] hover:bg-[var(--of-surface-elevated)] hover:text-[var(--of-text)]'
                            }`}
                          >
                            {sys.code.slice(0, 3)}
                          </NavLink>
                        );
                      })}
                    </div>
                  );
                }

                return (
                  <div key={groupKey}>
                    <button
                      type="button"
                      onClick={() => toggleGroup(groupKey)}
                      className="flex w-full items-center justify-between rounded-md px-2 py-1 text-[11px] font-medium text-[var(--of-text-dim)] transition-colors hover:bg-[var(--of-surface-elevated)] hover:text-[var(--of-text)]"
                    >
                      <span className="flex items-center gap-1.5">
                        <span
                          className="h-1.5 w-1.5 rounded-full"
                          style={{ backgroundColor: groupMeta.color }}
                        />
                        <span>{groupMeta.name}</span>
                      </span>
                      <span className="flex items-center gap-1 font-mono text-[10px]">
                        {items.length}
                        {isOpen ? (
                          <ChevronDown className="h-3 w-3" />
                        ) : (
                          <ChevronRight className="h-3 w-3" />
                        )}
                      </span>
                    </button>
                    {isOpen && (
                      <div className="mt-0.5 space-y-0.5 pl-2">
                        {items.map((sys) => {
                          const isActive = location.pathname === `/systems/${sys.code}`;
                          return (
                            <NavLink
                              key={sys.code}
                              to={`/systems/${sys.code}`}
                              className={`flex items-center justify-between rounded-md px-2 py-1.5 text-xs transition-colors ${
                                isActive
                                  ? 'border border-[var(--of-accent-border)] bg-[var(--of-accent-soft)] font-medium text-sky-700 dark:text-cyan-300'
                                  : 'border border-transparent text-[var(--of-text-muted)] hover:bg-[var(--of-surface-elevated)] hover:text-[var(--of-text)]'
                              }`}
                            >
                              <span className="flex min-w-0 items-center gap-2">
                                <span
                                  className="inline-flex w-11 shrink-0 justify-center rounded px-1 py-0.5 font-mono text-[10px] font-semibold"
                                  style={{
                                    backgroundColor: `${sys.color}1c`,
                                    color: sys.color,
                                  }}
                                >
                                  {sys.code}
                                </span>
                                <span className="truncate">{sys.name}</span>
                              </span>
                              <span className="tabular-nums font-mono text-[10px] text-[var(--of-text-dim)]">
                                {sys.recordCount}
                              </span>
                            </NavLink>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Footer status & user */}
      <div className="space-y-2 border-t border-[var(--of-border)] p-2.5">
        {!isCompact && user && (
          <div className="flex items-center justify-between gap-2 rounded-lg border border-[var(--of-border)] bg-[var(--of-surface)] px-2.5 py-2">
            <div className="min-w-0">
              <div className="truncate text-xs font-medium text-[var(--of-text)]">
                {user.displayName}
              </div>
              <div className="truncate font-mono text-[10px] text-[var(--of-text-dim)]">
                {ROLE_LABELS[user.role] ?? user.role}
              </div>
            </div>
            <button
              type="button"
              onClick={() => void handleLogout()}
              className="rounded-md p-1.5 text-[var(--of-text-dim)] transition-colors hover:bg-[var(--of-surface-elevated)] hover:text-rose-500"
              title="退出登录"
            >
              <LogOut className="h-3.5 w-3.5" />
            </button>
          </div>
        )}
        {!isCompact ? (
          <div className="flex items-center justify-between rounded-lg bg-[var(--of-surface-elevated)] px-2.5 py-2 text-[11px]">
            <span className="flex items-center gap-1.5 text-[var(--of-text-muted)]">
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  error ? 'bg-rose-500' : saving ? 'animate-pulse bg-amber-400' : 'bg-emerald-500'
                }`}
              />
              {error ? '连接异常' : saving ? '正在同步配置…' : 'SQLite WAL 在线'}
            </span>
            <span className="font-mono text-[10px] text-[var(--of-text-dim)]">v1.0</span>
          </div>
        ) : (
          <div className="flex flex-col items-center gap-1.5 py-1">
            <button
              type="button"
              onClick={() => void handleLogout()}
              className="rounded-md p-1.5 text-[var(--of-text-dim)] hover:text-rose-500"
              title="退出登录"
            >
              <LogOut className="h-3.5 w-3.5" />
            </button>
            <span
              className={`h-2 w-2 rounded-full ${error ? 'bg-rose-500' : 'bg-emerald-500'}`}
              title={error ? '连接异常' : 'SQLite WAL 在线'}
            />
          </div>
        )}
      </div>
    </div>
  );

  return (
    <div className="flex h-screen overflow-hidden bg-[var(--of-bg)] text-[var(--of-text)]">
      {/* Desktop Sidebar */}
      <aside
        className={`hidden shrink-0 border-r border-[var(--of-border)] bg-[var(--of-bg-subtle)] transition-[width] duration-200 lg:block ${
          collapsed ? 'w-16' : 'w-64'
        }`}
      >
        {renderSidebarContent(collapsed)}
      </aside>

      {/* Mobile Sidebar Overlay */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-black/60 backdrop-blur-[1px]"
            onClick={() => setMobileOpen(false)}
          />
          <aside className="relative z-10 h-full w-64 border-r border-[var(--of-border)] bg-[var(--of-bg-subtle)]">
            {renderSidebarContent(false)}
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top Control Bar */}
        <header className="flex h-14 shrink-0 items-center justify-between gap-3 border-b border-[var(--of-border)] bg-[var(--of-surface)] px-4">
          <div className="flex min-w-0 items-center gap-2">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="rounded-md p-1.5 text-[var(--of-text-muted)] hover:bg-[var(--of-surface-elevated)] lg:hidden"
              title="打开导航"
            >
              <Menu className="h-4 w-4" />
            </button>

            <span
              className={`shrink-0 rounded-md border px-2 py-0.5 font-mono text-[10px] font-semibold ${
                appMode === 'demo'
                  ? 'border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-400'
                  : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
              }`}
            >
              {appMode === 'demo' ? '演示沙箱' : '生产模式'}
            </span>

            <button
              type="button"
              onClick={() => navigate('/composer')}
              className="flex min-w-0 items-center gap-2 rounded-lg border border-[var(--of-border-strong)] bg-[var(--of-surface-elevated)] px-2.5 py-1 text-xs transition-colors hover:border-[var(--of-accent-border)]"
              title="点击查看/切换系统组合预设"
            >
              <Layers className="h-3.5 w-3.5 shrink-0 text-sky-600 dark:text-cyan-400" />
              <span className="truncate font-medium">
                {activePreset ? activePreset.name : `自定义组合 (${activeSystems.length} 套)`}
              </span>
              <span className="hidden font-mono text-[10px] text-[var(--of-text-dim)] sm:inline">
                {activeSystems.length}/16
              </span>
            </button>

            <button
              type="button"
              onClick={() => navigate('/composer')}
              className={`hidden items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium tabular-nums sm:flex ${maturityTone}`}
              title="治理成熟度评分"
            >
              <ShieldCheck className="h-3.5 w-3.5" />
              <span>成熟度 {maturity}</span>
            </button>

            {warningCount > 0 && (
              <button
                type="button"
                onClick={() => navigate('/composer')}
                className="hidden items-center gap-1 rounded-lg border border-amber-500/30 bg-amber-500/10 px-2 py-1 text-xs font-medium text-amber-600 xl:flex dark:text-amber-400"
              >
                <Activity className="h-3 w-3" />
                <span>{warningCount} 项依赖提醒</span>
              </button>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {user && (
              <span className="hidden items-center gap-1.5 rounded-lg border border-[var(--of-border)] bg-[var(--of-surface-elevated)] px-2.5 py-1 text-[11px] text-[var(--of-text-muted)] md:flex">
                <span className="font-medium text-[var(--of-text)]">{user.displayName}</span>
                <span className="font-mono text-[10px] text-[var(--of-text-dim)]">
                  {ROLE_LABELS[user.role] ?? user.role}
                </span>
              </span>
            )}

            <button
              type="button"
              onClick={toggleTheme}
              className="flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--of-border)] bg-[var(--of-surface-elevated)] text-[var(--of-text-muted)] transition-colors hover:border-[var(--of-border-strong)] hover:text-[var(--of-text)]"
              title={theme === 'dark' ? '切换浅色高管视图' : '切换深色控制塔视图'}
            >
              {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>

            <button
              type="button"
              onClick={() => setAiDrawerOpen(true)}
              className="flex items-center gap-2 rounded-lg border border-cyan-500/40 bg-cyan-500/10 px-3 py-1.5 text-xs font-medium text-sky-700 transition-colors hover:bg-cyan-500/20 dark:text-cyan-300"
            >
              <Sparkles className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">AI 助手</span>
              <kbd className="hidden rounded border border-cyan-500/30 bg-[var(--of-surface)] px-1 py-0.5 font-mono text-[10px] text-[var(--of-text-dim)] md:inline">
                ⌘K
              </kbd>
            </button>
          </div>
        </header>

        {/* Error Banner */}
        {error && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-rose-500/30 bg-rose-500/10 px-4 py-2 text-xs text-rose-600 dark:text-rose-300">
            <span>API 请求异常：{error}</span>
            {errorRequestId && (
              <span className="font-mono text-[10px] opacity-80">Request ID: {errorRequestId}</span>
            )}
          </div>
        )}

        {/* Page Body */}
        <main className="of-grid-bg flex-1 overflow-y-auto">
          {loading && !config ? (
            <div className="flex h-full items-center justify-center">
              <div className="flex flex-col items-center gap-3 text-sm text-[var(--of-text-muted)]">
                <div className="h-8 w-8 animate-spin rounded-full border-2 border-[var(--of-border-strong)] border-t-cyan-500" />
                <span>正在初始化 OmniFactory AI 控制塔…</span>
              </div>
            </div>
          ) : (
            <div className="mx-auto max-w-[1600px] p-4 md:p-6">{children}</div>
          )}
        </main>
      </div>

      {/* Global AI Slide-Over Drawer */}
      <AiDrawer />
    </div>
  );
}
