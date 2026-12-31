import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  Flag,
  KeyRound,
  Loader2,
  Lock,
  Plus,
  RefreshCw,
  RotateCcw,
  Shield,
  Trash2,
  Unlock,
  Upload,
  Users,
  X,
} from 'lucide-react';
import {
  ROLE_LABELS,
  SYSTEM_CODES,
  type AuditLogEntry,
  type FeatureFlag,
  type ImportBatch,
  type OutboxJob,
  type ServiceAccountSummary,
  type SystemCode,
  type UserProfile,
  type UserRole,
} from '@omnifactory/shared';
import {
  api,
  ApiError,
  type SystemStatusResponse,
} from '../api/client';
import { usePlatform } from '../context/PlatformContext';

type AdminTab = 'users' | 'audit' | 'outbox' | 'imports' | 'flags' | 'accounts';

const ROLE_OPTIONS: UserRole[] = ['admin', 'planner', 'supervisor', 'viewer'];

const IMPORT_ENTITY_TYPES = [
  { value: 'system_records', label: '业务单据 (SystemRecord)' },
  { value: 'master_materials', label: '物料主数据 (MDM)' },
  { value: 'inventory_opening', label: '期初库存 (WMS)' },
  { value: 'work_orders', label: '生产工单 (MES)' },
];

const OUTBOX_STATUS_CLS: Record<OutboxJob['status'], string> = {
  PENDING: 'bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-300',
  PROCESSING: 'bg-cyan-500/15 text-cyan-700 dark:text-cyan-300',
  DELIVERED: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
  RETRY_SCHEDULED: 'bg-amber-500/15 text-amber-700 dark:text-amber-300',
  DEAD_LETTER: 'bg-rose-500/15 text-rose-700 dark:text-rose-300',
  PAUSED: 'bg-indigo-500/15 text-indigo-700 dark:text-indigo-300',
};

function formatBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function downloadText(content: string, fileName: string, mime: string): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.click();
  URL.revokeObjectURL(url);
}

export function AdminPage() {
  const { user, refreshAuth, bumpDataVersion } = usePlatform();
  const [tab, setTab] = useState<AdminTab>('users');
  const [notice, setNotice] = useState<{ kind: 'ok' | 'err'; text: string; requestId?: string } | null>(null);

  // Tab 1: Users
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [usersLoading, setUsersLoading] = useState(false);
  const [showCreateUser, setShowCreateUser] = useState(false);
  const [newUser, setNewUser] = useState({
    username: '',
    displayName: '',
    role: 'planner' as UserRole,
    password: '',
  });
  const [creatingUser, setCreatingUser] = useState(false);

  // Tab 2: Audit logs
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);
  const [auditTotal, setAuditTotal] = useState(0);
  const [auditOffset, setAuditOffset] = useState(0);
  const auditLimit = 30;
  const [auditLoading, setAuditLoading] = useState(false);
  const [auditFilter, setAuditFilter] = useState({
    actor: '',
    resourceType: '',
    resourceId: '',
    requestId: '',
    result: '' as '' | AuditLogEntry['result'],
    from: '',
    to: '',
  });
  const [selectedAudit, setSelectedAudit] = useState<AuditLogEntry | null>(null);

  // Tab 3: Outbox
  const [outboxJobs, setOutboxJobs] = useState<OutboxJob[]>([]);
  const [outboxTotal, setOutboxTotal] = useState(0);
  const [outboxOffset, setOutboxOffset] = useState(0);
  const outboxLimit = 25;
  const [outboxStatus, setOutboxStatus] = useState<'' | OutboxJob['status']>('');
  const [outboxLoading, setOutboxLoading] = useState(false);
  const [replayingId, setReplayingId] = useState<string | null>(null);

  // Tab 4: Imports
  const [imports, setImports] = useState<ImportBatch[]>([]);
  const [importsLoading, setImportsLoading] = useState(false);
  const [importEntity, setImportEntity] = useState('system_records');
  const [importSystem, setImportSystem] = useState<SystemCode>('MES');
  const [importFormat, setImportFormat] = useState<'csv' | 'json'>('csv');
  const [importFileName, setImportFileName] = useState('');
  const [importContent, setImportContent] = useState('');
  const [stagingImport, setStagingImport] = useState(false);
  const [activeBatch, setActiveBatch] = useState<ImportBatch | null>(null);

  // Tab 5: Flags & System Status
  const [flags, setFlags] = useState<FeatureFlag[]>([]);
  const [sysStatus, setSysStatus] = useState<SystemStatusResponse | null>(null);
  const [flagsLoading, setFlagsLoading] = useState(false);

  // Tab 6: Service Accounts
  const [accounts, setAccounts] = useState<ServiceAccountSummary[]>([]);
  const [accountsLoading, setAccountsLoading] = useState(false);
  const [showCreateAcct, setShowCreateAcct] = useState(false);
  const [newAcct, setNewAcct] = useState({
    name: '',
    role: 'planner' as UserRole,
    scopes: 'integration:inbound,systems:read',
    expiresAt: '',
  });
  const [oneTimeKey, setOneTimeKey] = useState<{ name: string; key: string } | null>(null);

  const showErr = (err: unknown, fallback: string) => {
    if (err instanceof ApiError) {
      setNotice({ kind: 'err', text: err.message, requestId: err.requestId });
    } else {
      setNotice({ kind: 'err', text: err instanceof Error ? err.message : fallback });
    }
  };

  const loadUsers = useCallback(async () => {
    setUsersLoading(true);
    try {
      setUsers(await api.listUsers());
    } catch (err) {
      showErr(err, '加载用户列表失败');
    } finally {
      setUsersLoading(false);
    }
  }, []);

  const loadAudit = useCallback(async () => {
    setAuditLoading(true);
    try {
      const res = await api.getAuditLogs({
        actor: auditFilter.actor || undefined,
        resourceType: auditFilter.resourceType || undefined,
        resourceId: auditFilter.resourceId || undefined,
        requestId: auditFilter.requestId || undefined,
        result: auditFilter.result || undefined,
        from: auditFilter.from || undefined,
        to: auditFilter.to || undefined,
        limit: auditLimit,
        offset: auditOffset,
      });
      setAuditLogs(res.logs);
      setAuditTotal(res.pagination.total);
    } catch (err) {
      showErr(err, '加载审计日志失败');
    } finally {
      setAuditLoading(false);
    }
  }, [auditFilter, auditOffset]);

  const loadOutbox = useCallback(async () => {
    setOutboxLoading(true);
    try {
      const res = await api.getOutbox({
        status: outboxStatus || undefined,
        limit: outboxLimit,
        offset: outboxOffset,
      });
      setOutboxJobs(res.jobs);
      setOutboxTotal(res.pagination.total);
    } catch (err) {
      showErr(err, '加载 Outbox 队列失败');
    } finally {
      setOutboxLoading(false);
    }
  }, [outboxStatus, outboxOffset]);

  const loadImports = useCallback(async () => {
    setImportsLoading(true);
    try {
      const list = await api.listImports();
      setImports(list);
      if (!activeBatch && list.length > 0) setActiveBatch(list[0]);
    } catch (err) {
      showErr(err, '加载导入批次失败');
    } finally {
      setImportsLoading(false);
    }
  }, [activeBatch]);

  const loadFlagsAndStatus = useCallback(async () => {
    setFlagsLoading(true);
    try {
      const [fl, st] = await Promise.all([api.listFeatureFlags(), api.getSystemStatus()]);
      setFlags(fl);
      setSysStatus(st);
    } catch (err) {
      showErr(err, '加载功能开关或系统状态失败');
    } finally {
      setFlagsLoading(false);
    }
  }, []);

  const loadAccounts = useCallback(async () => {
    setAccountsLoading(true);
    try {
      setAccounts(await api.listServiceAccounts());
    } catch (err) {
      showErr(err, '加载服务账号失败');
    } finally {
      setAccountsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (tab === 'users') void loadUsers();
    else if (tab === 'audit') void loadAudit();
    else if (tab === 'outbox') void loadOutbox();
    else if (tab === 'imports') void loadImports();
    else if (tab === 'flags') void loadFlagsAndStatus();
    else if (tab === 'accounts') void loadAccounts();
  }, [tab, loadUsers, loadAudit, loadOutbox, loadImports, loadFlagsAndStatus, loadAccounts]);

  if (user?.role !== 'admin') {
    return (
      <div className="mx-auto max-w-lg py-16 text-center">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-rose-500/15 text-rose-500">
          <Lock className="h-6 w-6" />
        </div>
        <h2 className="mt-4 text-lg font-bold text-slate-900 dark:text-slate-100">
          403 · 仅限系统管理员访问
        </h2>
        <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
          当前角色「{user ? ROLE_LABELS[user.role] : '未登录'}」无权进入运维控制台。
        </p>
        <Link
          to="/"
          className="mt-5 inline-flex items-center rounded-lg bg-cyan-600 px-4 py-2 text-xs font-semibold text-white hover:bg-cyan-500"
        >
          返回控制塔首页
        </Link>
      </div>
    );
  }

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreatingUser(true);
    try {
      const created = await api.createUser(newUser);
      setUsers((prev) => [created, ...prev]);
      setShowCreateUser(false);
      setNewUser({ username: '', displayName: '', role: 'planner', password: '' });
      setNotice({ kind: 'ok', text: `已创建用户 ${created.username}` });
    } catch (err) {
      showErr(err, '创建用户失败');
    } finally {
      setCreatingUser(false);
    }
  };

  const handleUpdateUser = async (
    id: string,
    patch: Partial<{ role: UserRole; status: UserProfile['status'] }>,
  ) => {
    try {
      const updated = await api.updateUser(id, patch);
      setUsers((prev) => prev.map((u) => (u.id === updated.id ? updated : u)));
      setNotice({ kind: 'ok', text: `已更新用户 ${updated.username}` });
    } catch (err) {
      showErr(err, '更新用户失败');
    }
  };

  const handleExportAudit = async (format: 'csv' | 'json') => {
    try {
      const content = await api.exportAuditLogs(format, {
        actor: auditFilter.actor || undefined,
        resourceType: auditFilter.resourceType || undefined,
        resourceId: auditFilter.resourceId || undefined,
        requestId: auditFilter.requestId || undefined,
        result: auditFilter.result || undefined,
        from: auditFilter.from || undefined,
        to: auditFilter.to || undefined,
      });
      const text = typeof content === 'string' ? content : JSON.stringify(content, null, 2);
      downloadText(
        text,
        `omnifactory-audit-${new Date().toISOString().slice(0, 10)}.${format}`,
        format === 'csv' ? 'text/csv;charset=utf-8' : 'application/json;charset=utf-8',
      );
      setNotice({ kind: 'ok', text: `已导出审计日志 (${format.toUpperCase()})` });
    } catch (err) {
      showErr(err, '导出审计日志失败');
    }
  };

  const handleReplayOutbox = async (job: OutboxJob) => {
    setReplayingId(job.id);
    try {
      const res = await api.replayOutboxJob(job.id);
      setNotice({ kind: 'ok', text: res.message ?? `已重放 Outbox 任务 ${job.eventId}` });
      await loadOutbox();
      bumpDataVersion();
    } catch (err) {
      showErr(err, '重放死信失败');
    } finally {
      setReplayingId(null);
    }
  };

  const handleStageImport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!importContent.trim()) return;
    setStagingImport(true);
    try {
      let body: Parameters<typeof api.stageImport>[0];
      if (importFormat === 'json') {
        const parsed = JSON.parse(importContent) as unknown;
        const rows = Array.isArray(parsed)
          ? (parsed as Record<string, unknown>[])
          : ((parsed as { rows?: Record<string, unknown>[] }).rows ?? []);
        body = {
          entityType: importEntity,
          systemCode: importSystem,
          fileName: importFileName || `manual-${Date.now()}.json`,
          format: 'json',
          rows,
        };
      } else {
        body = {
          entityType: importEntity,
          systemCode: importSystem,
          fileName: importFileName || `manual-${Date.now()}.csv`,
          format: 'csv',
          csv: importContent,
        };
      }
      const batch = await api.stageImport(body);
      setActiveBatch(batch);
      setImports((prev) => [batch, ...prev]);
      setNotice({
        kind: batch.errorRows > 0 ? 'err' : 'ok',
        text: `暂存校验完成：共 ${batch.totalRows} 行，有效 ${batch.validRows} 行，错误 ${batch.errorRows} 行`,
      });
    } catch (err) {
      showErr(err, '暂存校验失败（请检查 JSON/CSV 格式）');
    } finally {
      setStagingImport(false);
    }
  };

  const handleCommitBatch = async (batchId: string) => {
    try {
      const updated = await api.commitImport(batchId);
      setActiveBatch(updated);
      setImports((prev) => prev.map((b) => (b.id === updated.id ? updated : b)));
      setNotice({ kind: 'ok', text: `批次 ${batchId} 已正式提交入库` });
      bumpDataVersion();
    } catch (err) {
      showErr(err, '提交导入批次失败');
    }
  };

  const handleRollbackBatch = async (batchId: string) => {
    if (!window.confirm(`确定回滚导入批次 ${batchId} 吗？该批次已写入的记录将被原子移除。`)) return;
    try {
      const updated = await api.rollbackImport(batchId);
      setActiveBatch(updated);
      setImports((prev) => prev.map((b) => (b.id === updated.id ? updated : b)));
      setNotice({ kind: 'ok', text: `批次 ${batchId} 已整体回滚` });
      bumpDataVersion();
    } catch (err) {
      showErr(err, '回滚导入批次失败');
    }
  };

  const handleToggleFlag = async (flag: FeatureFlag) => {
    try {
      const updated = await api.updateFeatureFlag(flag.key, !flag.enabled);
      setFlags((prev) => prev.map((f) => (f.key === updated.key ? updated : f)));
      await refreshAuth();
      setNotice({
        kind: 'ok',
        text: `功能开关 ${updated.key} 已${updated.enabled ? '开启' : '关闭'}（立即生效）`,
      });
    } catch (err) {
      showErr(err, '切换功能开关失败');
    }
  };

  const handleCreateAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await api.createServiceAccount({
        name: newAcct.name.trim(),
        role: newAcct.role,
        scopes: newAcct.scopes
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
        expiresAt: newAcct.expiresAt || undefined,
      });
      setAccounts((prev) => [res.serviceAccount, ...prev]);
      setShowCreateAcct(false);
      setNewAcct({ name: '', role: 'planner', scopes: 'integration:inbound,systems:read', expiresAt: '' });
      setOneTimeKey({ name: res.serviceAccount.name, key: res.apiKey });
    } catch (err) {
      showErr(err, '创建服务账号失败');
    }
  };

  const handleRotateAccount = async (acct: ServiceAccountSummary) => {
    if (!window.confirm(`确定轮换服务账号 ${acct.name} 的 API Key？旧密钥将立即失效。`)) return;
    try {
      const res = await api.rotateServiceAccount(acct.id);
      setAccounts((prev) => prev.map((a) => (a.id === res.serviceAccount.id ? res.serviceAccount : a)));
      setOneTimeKey({ name: res.serviceAccount.name, key: res.apiKey });
    } catch (err) {
      showErr(err, '轮换密钥失败');
    }
  };

  const handleRevokeAccount = async (acct: ServiceAccountSummary) => {
    if (!window.confirm(`确定立即吊销服务账号 ${acct.name}？`)) return;
    try {
      const updated = await api.revokeServiceAccount(acct.id);
      setAccounts((prev) => prev.map((a) => (a.id === updated.id ? updated : a)));
      setNotice({ kind: 'ok', text: `已吊销服务账号 ${updated.name}` });
    } catch (err) {
      showErr(err, '吊销服务账号失败');
    }
  };

  const TABS: { id: AdminTab; label: string; Icon: typeof Users }[] = [
    { id: 'users', label: '用户与角色', Icon: Users },
    { id: 'audit', label: '审计日志', Icon: Shield },
    { id: 'outbox', label: 'Outbox / 死信', Icon: Activity },
    { id: 'imports', label: '主数据与期初导入', Icon: Upload },
    { id: 'flags', label: '功能开关与状态', Icon: Flag },
    { id: 'accounts', label: '服务账号', Icon: KeyRound },
  ];

  return (
    <div className="space-y-5 of-fade-in">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900 dark:text-slate-100">
            运维管理控制台
          </h1>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            用户权限、不可篡改审计日志、Outbox 死信重放、暂存校验导入、功能开关与服务账号管理
          </p>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap gap-1.5 rounded-xl border border-slate-200 bg-white p-1.5 dark:border-slate-800 dark:bg-slate-900">
        {TABS.map(({ id, label, Icon }) => (
          <button
            key={id}
            type="button"
            onClick={() => {
              setTab(id);
              setNotice(null);
            }}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold transition ${
              tab === id
                ? 'bg-cyan-600 text-white shadow-sm'
                : 'text-slate-600 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800'
            }`}
          >
            <Icon className="h-3.5 w-3.5" />
            {label}
          </button>
        ))}
      </div>

      {/* Notice */}
      {notice && (
        <div
          className={`flex items-start justify-between gap-3 rounded-xl border px-4 py-3 text-xs ${
            notice.kind === 'ok'
              ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200'
              : 'border-rose-500/40 bg-rose-500/10 text-rose-800 dark:text-rose-200'
          }`}
        >
          <span>
            {notice.text}
            {notice.requestId && (
              <span className="ml-2 font-mono text-[10px] opacity-80">
                (requestId: {notice.requestId})
              </span>
            )}
          </span>
          <button type="button" onClick={() => setNotice(null)} className="opacity-70 hover:opacity-100">
            关闭
          </button>
        </div>
      )}

      {/* Tab 1: Users & Roles */}
      {tab === 'users' && (
        <div className="rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900 overflow-hidden">
          <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3 dark:border-slate-800">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              用户与角色列表 ({users.length})
            </h2>
            <button
              type="button"
              onClick={() => setShowCreateUser(true)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-cyan-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-cyan-500"
            >
              <Plus className="h-3.5 w-3.5" />
              新建用户
            </button>
          </div>

          {usersLoading ? (
            <div className="flex justify-center py-12"><Loader2 className="h-6 w-6 animate-spin text-cyan-500" /></div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-slate-500 dark:bg-slate-950/60 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="px-4 py-2.5 font-medium">用户名</th>
                    <th className="px-4 py-2.5 font-medium">显示名</th>
                    <th className="px-4 py-2.5 font-medium">角色</th>
                    <th className="px-4 py-2.5 font-medium">状态</th>
                    <th className="px-4 py-2.5 font-medium">创建时间</th>
                    <th className="px-4 py-2.5 font-medium text-right">操作</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                  {users.map((u) => (
                    <tr key={u.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                      <td className="px-4 py-3 font-mono font-semibold text-slate-900 dark:text-slate-100">
                        {u.username}
                      </td>
                      <td className="px-4 py-3 text-slate-700 dark:text-slate-300">{u.displayName}</td>
                      <td className="px-4 py-3">
                        <select
                          value={u.role}
                          onChange={(e) => void handleUpdateUser(u.id, { role: e.target.value as UserRole })}
                          className="rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                        >
                          {ROLE_OPTIONS.map((r) => (
                            <option key={r} value={r}>
                              {ROLE_LABELS[r]} ({r})
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={`rounded px-2 py-0.5 font-mono text-[10px] font-semibold ${
                            u.status === 'active'
                              ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                              : u.status === 'locked'
                                ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                                : 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                          }`}
                        >
                          {u.status}
                        </span>
                      </td>
                      <td className="px-4 py-3 font-mono text-[11px] text-slate-500">
                        {new Date(u.createdAt).toLocaleDateString('zh-CN')}
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        <div className="inline-flex gap-1.5">
                          {u.status !== 'active' ? (
                            <button
                              type="button"
                              onClick={() => void handleUpdateUser(u.id, { status: 'active' })}
                              className="inline-flex items-center gap-1 rounded border border-emerald-500/30 bg-emerald-500/10 px-2 py-1 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300"
                            >
                              <Unlock className="h-3 w-3" />
                              启用/解锁
                            </button>
                          ) : (
                            <button
                              type="button"
                              disabled={u.id === user.id}
                              onClick={() => void handleUpdateUser(u.id, { status: 'disabled' })}
                              className="inline-flex items-center gap-1 rounded border border-rose-500/30 bg-rose-500/10 px-2 py-1 text-[11px] font-semibold text-rose-700 disabled:opacity-40 dark:text-rose-300"
                            >
                              <Lock className="h-3 w-3" />
                              禁用
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Tab 2: Audit Logs */}
      {tab === 'audit' && (
        <div className="space-y-4">
          <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900 space-y-3">
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3 lg:grid-cols-6 text-xs">
              <input
                value={auditFilter.actor}
                onChange={(e) => { setAuditFilter({ ...auditFilter, actor: e.target.value }); setAuditOffset(0); }}
                placeholder="操作人 actor"
                className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 outline-none focus:border-cyan-500 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
              />
              <input
                value={auditFilter.resourceType}
                onChange={(e) => { setAuditFilter({ ...auditFilter, resourceType: e.target.value }); setAuditOffset(0); }}
                placeholder="资源类型 resourceType"
                className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 outline-none focus:border-cyan-500 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
              />
              <input
                value={auditFilter.resourceId}
                onChange={(e) => { setAuditFilter({ ...auditFilter, resourceId: e.target.value }); setAuditOffset(0); }}
                placeholder="资源ID resourceId"
                className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 font-mono outline-none focus:border-cyan-500 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
              />
              <input
                value={auditFilter.requestId}
                onChange={(e) => { setAuditFilter({ ...auditFilter, requestId: e.target.value }); setAuditOffset(0); }}
                placeholder="requestId"
                className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 font-mono outline-none focus:border-cyan-500 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
              />
              <select
                value={auditFilter.result}
                onChange={(e) => { setAuditFilter({ ...auditFilter, result: e.target.value as '' | AuditLogEntry['result'] }); setAuditOffset(0); }}
                className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 outline-none focus:border-cyan-500 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
              >
                <option value="">全部结果</option>
                <option value="success">success</option>
                <option value="denied">denied</option>
                <option value="failed">failed</option>
              </select>
              <div className="flex gap-1.5">
                <button
                  type="button"
                  onClick={() => void handleExportAudit('csv')}
                  className="flex-1 inline-flex items-center justify-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2 py-1.5 font-semibold hover:border-cyan-500 dark:border-slate-700 dark:bg-slate-800"
                >
                  <Download className="h-3.5 w-3.5" />
                  CSV
                </button>
                <button
                  type="button"
                  onClick={() => void handleExportAudit('json')}
                  className="flex-1 inline-flex items-center justify-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2 py-1.5 font-semibold hover:border-cyan-500 dark:border-slate-700 dark:bg-slate-800"
                >
                  <Download className="h-3.5 w-3.5" />
                  JSON
                </button>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="text-slate-500">时间范围:</span>
              <input
                type="date"
                value={auditFilter.from}
                onChange={(e) => { setAuditFilter({ ...auditFilter, from: e.target.value }); setAuditOffset(0); }}
                className="rounded border border-slate-200 bg-slate-50 px-2 py-1 dark:border-slate-700 dark:bg-slate-800"
              />
              <span className="text-slate-400">至</span>
              <input
                type="date"
                value={auditFilter.to}
                onChange={(e) => { setAuditFilter({ ...auditFilter, to: e.target.value }); setAuditOffset(0); }}
                className="rounded border border-slate-200 bg-slate-50 px-2 py-1 dark:border-slate-700 dark:bg-slate-800"
              />
              <button
                type="button"
                onClick={() => void loadAudit()}
                className="ml-auto inline-flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-1 font-medium hover:border-cyan-500 dark:border-slate-700"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                刷新
              </button>
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900 overflow-hidden">
            {auditLoading ? (
              <div className="flex justify-center py-12"><Loader2 className="h-6 w-6 animate-spin text-cyan-500" /></div>
            ) : auditLogs.length === 0 ? (
              <div className="py-12 text-center text-xs text-slate-400">无匹配审计记录</div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 text-slate-500 dark:bg-slate-950/60 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                    <tr>
                      <th className="px-4 py-2.5 font-medium">时间</th>
                      <th className="px-4 py-2.5 font-medium">操作人</th>
                      <th className="px-4 py-2.5 font-medium">动作</th>
                      <th className="px-4 py-2.5 font-medium">资源</th>
                      <th className="px-4 py-2.5 font-medium">结果</th>
                      <th className="px-4 py-2.5 font-medium">requestId</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                    {auditLogs.map((log) => (
                      <tr
                        key={log.id}
                        onClick={() => setSelectedAudit(log)}
                        className="cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/40"
                      >
                        <td className="px-4 py-2.5 font-mono text-[11px] text-slate-500 whitespace-nowrap">
                          {new Date(log.createdAt).toLocaleString('zh-CN')}
                        </td>
                        <td className="px-4 py-2.5 whitespace-nowrap">
                          <span className="font-medium text-slate-900 dark:text-slate-100">{log.actorName}</span>
                          <span className="ml-1.5 font-mono text-[10px] text-slate-400">{log.actorRole}</span>
                        </td>
                        <td className="px-4 py-2.5 font-mono text-[11px] text-cyan-600 dark:text-cyan-400">
                          {log.action}
                        </td>
                        <td className="px-4 py-2.5 font-mono text-[11px] text-slate-700 dark:text-slate-300">
                          {log.resourceType}:{log.resourceId}
                        </td>
                        <td className="px-4 py-2.5">
                          <span
                            className={`rounded px-2 py-0.5 font-mono text-[10px] font-semibold ${
                              log.result === 'success'
                                ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                : log.result === 'denied'
                                  ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                                  : 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                            }`}
                          >
                            {log.result}
                          </span>
                        </td>
                        <td className="px-4 py-2.5 font-mono text-[10px] text-slate-400">{log.requestId}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <div className="flex items-center justify-between border-t border-slate-200 px-4 py-2.5 text-xs dark:border-slate-800">
              <span className="text-slate-500">共 {auditTotal} 条</span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={auditOffset === 0}
                  onClick={() => setAuditOffset((o) => Math.max(0, o - auditLimit))}
                  className="inline-flex items-center gap-1 rounded border border-slate-200 px-2.5 py-1 disabled:opacity-40 dark:border-slate-700"
                >
                  <ChevronLeft className="h-3.5 w-3.5" />上一页
                </button>
                <span className="font-mono text-[11px]">
                  {Math.floor(auditOffset / auditLimit) + 1} / {Math.max(1, Math.ceil(auditTotal / auditLimit))}
                </span>
                <button
                  type="button"
                  disabled={auditOffset + auditLimit >= auditTotal}
                  onClick={() => setAuditOffset((o) => o + auditLimit)}
                  className="inline-flex items-center gap-1 rounded border border-slate-200 px-2.5 py-1 disabled:opacity-40 dark:border-slate-700"
                >
                  下一页<ChevronRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Tab 3: Outbox / Dead-letter */}
      {tab === 'outbox' && (
        <div className="rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900 overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-4 py-3 dark:border-slate-800">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Outbox 外发队列与死信台账 ({outboxTotal})
            </h2>
            <div className="flex items-center gap-2">
              <select
                value={outboxStatus}
                onChange={(e) => { setOutboxStatus(e.target.value as '' | OutboxJob['status']); setOutboxOffset(0); }}
                className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800"
              >
                <option value="">全部状态</option>
                <option value="PENDING">PENDING</option>
                <option value="PROCESSING">PROCESSING</option>
                <option value="DELIVERED">DELIVERED</option>
                <option value="RETRY_SCHEDULED">RETRY_SCHEDULED</option>
                <option value="DEAD_LETTER">DEAD_LETTER</option>
                <option value="PAUSED">PAUSED</option>
              </select>
              <Link
                to="/integration"
                className="rounded-lg border border-cyan-500/40 bg-cyan-500/10 px-2.5 py-1.5 text-xs font-semibold text-cyan-700 dark:text-cyan-300"
              >
                跳转对账台
              </Link>
              <button
                type="button"
                onClick={() => void loadOutbox()}
                className="rounded-lg border border-slate-200 p-1.5 hover:border-cyan-500 dark:border-slate-700"
              >
                <RefreshCw className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {outboxLoading ? (
            <div className="flex justify-center py-12"><Loader2 className="h-6 w-6 animate-spin text-cyan-500" /></div>
          ) : outboxJobs.length === 0 ? (
            <div className="py-12 text-center text-xs text-slate-400">当前无 Outbox 任务记录</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-slate-500 dark:bg-slate-950/60 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="px-4 py-2.5 font-medium">eventId</th>
                    <th className="px-4 py-2.5 font-medium">适配器</th>
                    <th className="px-4 py-2.5 font-medium">状态</th>
                    <th className="px-4 py-2.5 font-medium text-center">尝试</th>
                    <th className="px-4 py-2.5 font-medium">远端凭证 / 错误</th>
                    <th className="px-4 py-2.5 font-medium text-right">操作</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                  {outboxJobs.map((job) => (
                    <tr key={job.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                      <td className="px-4 py-3 font-mono font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                        {job.eventId}
                      </td>
                      <td className="px-4 py-3 font-mono text-[11px] text-slate-600 dark:text-slate-300">
                        {job.adapterName}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <span className={`rounded px-2 py-0.5 font-mono text-[10px] font-semibold ${OUTBOX_STATUS_CLS[job.status]}`}>
                          {job.status}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-center font-mono">
                        {job.attemptCount}/{job.maxAttempts}
                      </td>
                      <td className="px-4 py-3 max-w-xs">
                        {job.remoteVoucherNo && (
                          <div className="font-mono text-[11px] text-emerald-600 dark:text-emerald-400">
                            {job.remoteVoucherNo}
                          </div>
                        )}
                        {job.lastError && (
                          <div className="truncate text-[10px] text-rose-600 dark:text-rose-400">
                            {job.lastError}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        {(job.status === 'DEAD_LETTER' || job.status === 'RETRY_SCHEDULED' || job.status === 'PAUSED') && (
                          <button
                            type="button"
                            disabled={replayingId === job.id}
                            onClick={() => void handleReplayOutbox(job)}
                            className="inline-flex items-center gap-1 rounded bg-cyan-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-cyan-500 disabled:opacity-50"
                          >
                            {replayingId === job.id ? <Loader2 className="h-3 w-3 animate-spin" /> : <RotateCcw className="h-3 w-3" />}
                            一键重放
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <div className="flex items-center justify-between border-t border-slate-200 px-4 py-2.5 text-xs dark:border-slate-800">
            <span className="text-slate-500">共 {outboxTotal} 条</span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={outboxOffset === 0}
                onClick={() => setOutboxOffset((o) => Math.max(0, o - outboxLimit))}
                className="inline-flex items-center gap-1 rounded border border-slate-200 px-2.5 py-1 disabled:opacity-40 dark:border-slate-700"
              >
                <ChevronLeft className="h-3.5 w-3.5" />上一页
              </button>
              <button
                type="button"
                disabled={outboxOffset + outboxLimit >= outboxTotal}
                onClick={() => setOutboxOffset((o) => o + outboxLimit)}
                className="inline-flex items-center gap-1 rounded border border-slate-200 px-2.5 py-1 disabled:opacity-40 dark:border-slate-700"
              >
                下一页<ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Tab 4: Imports */}
      {tab === 'imports' && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <form
            onSubmit={handleStageImport}
            className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900 space-y-3 text-xs"
          >
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              暂存校验导入 (Staging Import · F-05)
            </h2>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              所有数据先写入暂存区执行逐行校验，存在错误行时禁止提交，避免脏数据污染正式库。
            </p>
            <div className="grid grid-cols-3 gap-2.5">
              <div>
                <label className="mb-1 block font-medium text-slate-600 dark:text-slate-300">实体类型</label>
                <select
                  value={importEntity}
                  onChange={(e) => setImportEntity(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 bg-slate-50 px-2 py-1.5 dark:border-slate-700 dark:bg-slate-800"
                >
                  {IMPORT_ENTITY_TYPES.map((t) => (
                    <option key={t.value} value={t.value}>{t.label}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block font-medium text-slate-600 dark:text-slate-300">目标系统</label>
                <select
                  value={importSystem}
                  onChange={(e) => setImportSystem(e.target.value as SystemCode)}
                  className="w-full rounded-lg border border-slate-200 bg-slate-50 px-2 py-1.5 font-mono dark:border-slate-700 dark:bg-slate-800"
                >
                  {SYSTEM_CODES.map((c) => <option key={c} value={c}>{c}</option>)}
                </select>
              </div>
              <div>
                <label className="mb-1 block font-medium text-slate-600 dark:text-slate-300">格式</label>
                <select
                  value={importFormat}
                  onChange={(e) => setImportFormat(e.target.value as 'csv' | 'json')}
                  className="w-full rounded-lg border border-slate-200 bg-slate-50 px-2 py-1.5 dark:border-slate-700 dark:bg-slate-800"
                >
                  <option value="csv">CSV</option>
                  <option value="json">JSON</option>
                </select>
              </div>
            </div>
            <input
              value={importFileName}
              onChange={(e) => setImportFileName(e.target.value)}
              placeholder="批次文件名标识（可选）"
              className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 font-mono dark:border-slate-700 dark:bg-slate-800"
            />
            <textarea
              rows={8}
              value={importContent}
              onChange={(e) => setImportContent(e.target.value)}
              placeholder={
                importFormat === 'csv'
                  ? 'recordNo,title,status,owner,quantity,unit\nMES-IMP-01,期初工单导入示例,OPEN,计划员,10,台'
                  : '[{"recordNo":"MES-IMP-01","title":"期初工单导入示例","status":"OPEN","owner":"计划员","quantity":10,"unit":"台"}]'
              }
              className="w-full rounded-lg border border-slate-200 bg-slate-50 p-3 font-mono text-[11px] outline-none focus:border-cyan-500 dark:border-slate-700 dark:bg-slate-950"
            />
            <button
              type="submit"
              disabled={stagingImport || !importContent.trim()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-cyan-600 px-4 py-2 font-semibold text-white hover:bg-cyan-500 disabled:opacity-50"
            >
              {stagingImport ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}
              暂存并逐行校验
            </button>
          </form>

          <div className="space-y-4">
            {/* Active batch validation details */}
            {activeBatch && (
              <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900 space-y-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="font-mono font-bold text-slate-900 dark:text-slate-100">
                      {activeBatch.fileName || activeBatch.id}
                    </div>
                    <div className="text-[11px] text-slate-500">
                      总行数 {activeBatch.totalRows} · 有效 {activeBatch.validRows} · 错误{' '}
                      <span className={activeBatch.errorRows > 0 ? 'text-rose-500 font-bold' : ''}>
                        {activeBatch.errorRows}
                      </span>
                    </div>
                  </div>
                  <span className="rounded bg-slate-100 px-2 py-0.5 font-mono text-[10px] font-semibold dark:bg-slate-800">
                    {activeBatch.status}
                  </span>
                </div>

                {activeBatch.errors.length > 0 && (
                  <div className="max-h-48 overflow-y-auto rounded-lg border border-rose-500/30">
                    <table className="w-full text-left text-[11px]">
                      <thead className="bg-rose-500/10 text-rose-700 dark:text-rose-300">
                        <tr>
                          <th className="px-2.5 py-1.5">行</th>
                          <th className="px-2.5 py-1.5">字段</th>
                          <th className="px-2.5 py-1.5">错误码</th>
                          <th className="px-2.5 py-1.5">说明</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-rose-500/15">
                        {activeBatch.errors.map((err, i) => (
                          <tr key={`${err.row}-${err.field}-${i}`}>
                            <td className="px-2.5 py-1 font-mono">{err.row}</td>
                            <td className="px-2.5 py-1 font-mono">{err.field}</td>
                            <td className="px-2.5 py-1 font-mono">{err.code}</td>
                            <td className="px-2.5 py-1">{err.message}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                <div className="flex flex-wrap gap-2">
                  {(activeBatch.status === 'VALIDATED' || activeBatch.status === 'STAGED') && (
                    <button
                      type="button"
                      disabled={activeBatch.errorRows > 0}
                      onClick={() => void handleCommitBatch(activeBatch.id)}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 font-semibold text-white hover:bg-emerald-500 disabled:opacity-40"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      确认提交入库
                    </button>
                  )}
                  {activeBatch.status === 'COMMITTED' && (
                    <button
                      type="button"
                      onClick={() => void handleRollbackBatch(activeBatch.id)}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-3 py-1.5 font-semibold text-white hover:bg-rose-500"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      整体回滚
                    </button>
                  )}
                </div>
              </div>
            )}

            {/* Batch history */}
            <div className="rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900 overflow-hidden">
              <div className="border-b border-slate-200 px-4 py-2.5 text-xs font-semibold dark:border-slate-800">
                历史导入批次 ({imports.length})
              </div>
              {importsLoading ? (
                <div className="flex justify-center py-8"><Loader2 className="h-5 w-5 animate-spin text-cyan-500" /></div>
              ) : imports.length === 0 ? (
                <div className="py-8 text-center text-xs text-slate-400">暂无导入批次</div>
              ) : (
                <div className="divide-y divide-slate-100 dark:divide-slate-800/80 max-h-64 overflow-y-auto">
                  {imports.map((b) => (
                    <button
                      key={b.id}
                      type="button"
                      onClick={() => setActiveBatch(b)}
                      className={`w-full px-4 py-2.5 text-left text-xs hover:bg-slate-50 dark:hover:bg-slate-800/40 ${
                        activeBatch?.id === b.id ? 'bg-cyan-500/5' : ''
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono font-semibold truncate">{b.fileName || b.id}</span>
                        <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] dark:bg-slate-800">
                          {b.status}
                        </span>
                      </div>
                      <div className="mt-0.5 text-[10px] text-slate-400">
                        {b.entityType} · 有效 {b.validRows}/{b.totalRows} · 错误 {b.errorRows}
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Tab 5: Feature Flags & System Status */}
      {tab === 'flags' && (
        <div className="space-y-4">
          {flagsLoading ? (
            <div className="flex justify-center py-12"><Loader2 className="h-6 w-6 animate-spin text-cyan-500" /></div>
          ) : (
            <>
              {sysStatus && (
                <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                  <div className="rounded-xl border border-slate-200 bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900">
                    <div className="text-[11px] text-slate-500">运行版本 / 模式</div>
                    <div className="mt-1 font-mono text-sm font-bold text-slate-900 dark:text-slate-100">
                      v{sysStatus.version} · {sysStatus.appMode}
                    </div>
                  </div>
                  <div className="rounded-xl border border-slate-200 bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900">
                    <div className="text-[11px] text-slate-500">Schema 版本 / DB 体积</div>
                    <div className="mt-1 font-mono text-sm font-bold text-slate-900 dark:text-slate-100">
                      v{sysStatus.schemaVersion} · {formatBytes(sysStatus.dbSizeBytes)}
                    </div>
                  </div>
                  <div className="rounded-xl border border-slate-200 bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900">
                    <div className="text-[11px] text-slate-500">Outbox 积压 / 死信</div>
                    <div className="mt-1 font-mono text-sm font-bold text-slate-900 dark:text-slate-100">
                      {sysStatus.outboxBacklog ?? 0} /{' '}
                      <span className={(sysStatus.outboxDeadLetter ?? 0) > 0 ? 'text-rose-500' : 'text-emerald-500'}>
                        {sysStatus.outboxDeadLetter ?? 0}
                      </span>
                    </div>
                  </div>
                  <div className="rounded-xl border border-slate-200 bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900">
                    <div className="text-[11px] text-slate-500">AI 熔断 / 日配额</div>
                    <div className="mt-1 font-mono text-sm font-bold text-slate-900 dark:text-slate-100">
                      {sysStatus.aiCircuitOpen ? (
                        <span className="text-rose-500">已熔断</span>
                      ) : (
                        <span className="text-emerald-500">正常</span>
                      )}{' '}
                      · {sysStatus.aiDailyUsed ?? 0}/{sysStatus.aiDailyQuota ?? '∞'}
                    </div>
                  </div>
                </div>
              )}

              <div className="rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900 overflow-hidden">
                <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3 dark:border-slate-800">
                  <div className="flex items-center gap-2 text-sm font-semibold">
                    <AlertTriangle className="h-4 w-4 text-amber-500" />
                    运行时功能开关（切换后立即生效，请谨慎操作）
                  </div>
                  <button
                    type="button"
                    onClick={() => void loadFlagsAndStatus()}
                    className="rounded-lg border border-slate-200 p-1.5 hover:border-cyan-500 dark:border-slate-700"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                  </button>
                </div>
                <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
                  {flags.map((flag) => (
                    <div key={flag.key} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5">
                      <div>
                        <div className="font-mono text-xs font-bold text-slate-900 dark:text-slate-100">
                          {flag.key}
                        </div>
                        <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                          {flag.description}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleToggleFlag(flag)}
                        className={`rounded-full px-3.5 py-1 text-xs font-semibold transition ${
                          flag.enabled
                            ? 'bg-emerald-500 text-white hover:bg-emerald-600'
                            : 'bg-slate-200 text-slate-600 hover:bg-slate-300 dark:bg-slate-800 dark:text-slate-300'
                        }`}
                      >
                        {flag.enabled ? '已开启 ON' : '已关闭 OFF'}
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            </>
          )}
        </div>
      )}

      {/* Tab 6: Service Accounts */}
      {tab === 'accounts' && (
        <div className="rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900 overflow-hidden">
          <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3 dark:border-slate-800">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              服务账号与 API Key ({accounts.length})
            </h2>
            <button
              type="button"
              onClick={() => setShowCreateAcct(true)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-cyan-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-cyan-500"
            >
              <Plus className="h-3.5 w-3.5" />
              新建服务账号
            </button>
          </div>

          {accountsLoading ? (
            <div className="flex justify-center py-12"><Loader2 className="h-6 w-6 animate-spin text-cyan-500" /></div>
          ) : accounts.length === 0 ? (
            <div className="py-12 text-center text-xs text-slate-400">暂无服务账号</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-slate-500 dark:bg-slate-950/60 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="px-4 py-2.5 font-medium">名称</th>
                    <th className="px-4 py-2.5 font-medium">密钥前缀</th>
                    <th className="px-4 py-2.5 font-medium">角色 / Scopes</th>
                    <th className="px-4 py-2.5 font-medium">状态</th>
                    <th className="px-4 py-2.5 font-medium">最近使用</th>
                    <th className="px-4 py-2.5 font-medium text-right">操作</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                  {accounts.map((a) => (
                    <tr key={a.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                      <td className="px-4 py-3 font-semibold text-slate-900 dark:text-slate-100">{a.name}</td>
                      <td className="px-4 py-3 font-mono text-[11px] text-slate-600 dark:text-slate-300">
                        {a.keyPrefix}…
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-mono text-[10px] text-cyan-600 dark:text-cyan-400">{a.role}</div>
                        <div className="text-[10px] text-slate-400">{a.scopes.join(', ')}</div>
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={`rounded px-2 py-0.5 font-mono text-[10px] font-semibold ${
                            a.status === 'active'
                              ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                              : 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                          }`}
                        >
                          {a.status}
                        </span>
                      </td>
                      <td className="px-4 py-3 font-mono text-[11px] text-slate-400">
                        {a.lastUsedAt ? new Date(a.lastUsedAt).toLocaleString('zh-CN') : '从未使用'}
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        {a.status === 'active' && (
                          <div className="inline-flex gap-1.5">
                            <button
                              type="button"
                              onClick={() => void handleRotateAccount(a)}
                              className="inline-flex items-center gap-1 rounded border border-amber-500/30 bg-amber-500/10 px-2 py-1 text-[11px] font-semibold text-amber-700 dark:text-amber-300"
                            >
                              <RotateCcw className="h-3 w-3" />
                              轮换
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleRevokeAccount(a)}
                              className="inline-flex items-center gap-1 rounded border border-rose-500/30 bg-rose-500/10 px-2 py-1 text-[11px] font-semibold text-rose-700 dark:text-rose-300"
                            >
                              <Trash2 className="h-3 w-3" />
                              吊销
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Create User Modal */}
      {showCreateUser && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-sm"
          onClick={() => setShowCreateUser(false)}
        >
          <form
            onSubmit={handleCreateUser}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl dark:border-slate-700 dark:bg-slate-900 space-y-4 text-xs"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold">新建系统用户</h3>
              <button type="button" onClick={() => setShowCreateUser(false)} className="text-slate-400">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="space-y-3">
              <input
                required
                value={newUser.username}
                onChange={(e) => setNewUser({ ...newUser, username: e.target.value })}
                placeholder="登录用户名"
                className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono dark:border-slate-700 dark:bg-slate-800"
              />
              <input
                required
                value={newUser.displayName}
                onChange={(e) => setNewUser({ ...newUser, displayName: e.target.value })}
                placeholder="显示名称"
                className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 dark:border-slate-700 dark:bg-slate-800"
              />
              <select
                value={newUser.role}
                onChange={(e) => setNewUser({ ...newUser, role: e.target.value as UserRole })}
                className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 dark:border-slate-700 dark:bg-slate-800"
              >
                {ROLE_OPTIONS.map((r) => <option key={r} value={r}>{ROLE_LABELS[r]} ({r})</option>)}
              </select>
              <input
                required
                type="password"
                minLength={8}
                value={newUser.password}
                onChange={(e) => setNewUser({ ...newUser, password: e.target.value })}
                placeholder="初始密码（至少 8 位）"
                className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 dark:border-slate-700 dark:bg-slate-800"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setShowCreateUser(false)} className="rounded-lg border border-slate-200 px-3 py-2 dark:border-slate-700">取消</button>
              <button type="submit" disabled={creatingUser} className="rounded-lg bg-cyan-600 px-4 py-2 font-semibold text-white hover:bg-cyan-500">
                创建
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Create Service Account Modal */}
      {showCreateAcct && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-sm"
          onClick={() => setShowCreateAcct(false)}
        >
          <form
            onSubmit={handleCreateAccount}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl dark:border-slate-700 dark:bg-slate-900 space-y-4 text-xs"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold">新建服务账号</h3>
              <button type="button" onClick={() => setShowCreateAcct(false)} className="text-slate-400">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="space-y-3">
              <input
                required
                value={newAcct.name}
                onChange={(e) => setNewAcct({ ...newAcct, name: e.target.value })}
                placeholder="账号名称（例如：erp-inbound-sync）"
                className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 dark:border-slate-700 dark:bg-slate-800"
              />
              <select
                value={newAcct.role}
                onChange={(e) => setNewAcct({ ...newAcct, role: e.target.value as UserRole })}
                className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 dark:border-slate-700 dark:bg-slate-800"
              >
                {ROLE_OPTIONS.map((r) => <option key={r} value={r}>{ROLE_LABELS[r]} ({r})</option>)}
              </select>
              <input
                value={newAcct.scopes}
                onChange={(e) => setNewAcct({ ...newAcct, scopes: e.target.value })}
                placeholder="Scopes（逗号分隔）"
                className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono dark:border-slate-700 dark:bg-slate-800"
              />
              <input
                type="date"
                value={newAcct.expiresAt}
                onChange={(e) => setNewAcct({ ...newAcct, expiresAt: e.target.value })}
                className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 dark:border-slate-700 dark:bg-slate-800"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setShowCreateAcct(false)} className="rounded-lg border border-slate-200 px-3 py-2 dark:border-slate-700">取消</button>
              <button type="submit" className="rounded-lg bg-cyan-600 px-4 py-2 font-semibold text-white hover:bg-cyan-500">创建</button>
            </div>
          </form>
        </div>
      )}

      {/* One-time API Key reveal modal */}
      {oneTimeKey && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4 backdrop-blur-sm">
          <div className="w-full max-w-lg rounded-2xl border border-amber-500/40 bg-white p-6 shadow-2xl dark:bg-slate-900 space-y-4">
            <div className="flex items-center gap-2 text-amber-600 dark:text-amber-400">
              <AlertTriangle className="h-5 w-5" />
              <h3 className="text-base font-bold">请立即保存 API Key（仅展示这一次）</h3>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-300">
              服务账号 <strong>{oneTimeKey.name}</strong> 的明文密钥不会再次存储或回显。关闭弹窗后若遗失请执行轮换。
            </p>
            <div className="flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3 dark:border-slate-700 dark:bg-slate-950">
              <code className="flex-1 break-all font-mono text-xs text-slate-900 dark:text-slate-100">
                {oneTimeKey.key}
              </code>
              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard.writeText(oneTimeKey.key);
                  setNotice({ kind: 'ok', text: 'API Key 已复制到剪贴板' });
                }}
                className="inline-flex items-center gap-1 rounded bg-cyan-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-cyan-500"
              >
                <Copy className="h-3.5 w-3.5" />
                复制
              </button>
            </div>
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setOneTimeKey(null)}
                className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white dark:bg-slate-100 dark:text-slate-900"
              >
                我已安全保存，关闭
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Audit Detail Drawer */}
      {selectedAudit && (
        <div
          className="fixed inset-0 z-50 flex justify-end bg-slate-950/50 backdrop-blur-xs"
          onClick={() => setSelectedAudit(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="h-full w-full max-w-md border-l border-slate-200 bg-white p-6 shadow-2xl dark:border-slate-800 dark:bg-slate-900 overflow-y-auto of-drawer-enter space-y-4 text-xs"
          >
            <div className="flex items-start justify-between border-b border-slate-200 pb-3 dark:border-slate-800">
              <div>
                <div className="font-mono text-sm font-bold text-cyan-600 dark:text-cyan-400">
                  {selectedAudit.action}
                </div>
                <div className="mt-1 text-[11px] text-slate-400 font-mono">
                  requestId: {selectedAudit.requestId}
                </div>
              </div>
              <button type="button" onClick={() => setSelectedAudit(null)} className="text-slate-400">
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div className="rounded bg-slate-50 p-2 dark:bg-slate-950">
                <div className="text-slate-400">操作人</div>
                <div className="font-semibold">{selectedAudit.actorName} ({selectedAudit.actorRole})</div>
              </div>
              <div className="rounded bg-slate-50 p-2 dark:bg-slate-950">
                <div className="text-slate-400">资源</div>
                <div className="font-mono">{selectedAudit.resourceType}:{selectedAudit.resourceId}</div>
              </div>
            </div>
            {selectedAudit.beforeSummary && (
              <div>
                <div className="mb-1 font-semibold">变更前 (beforeSummary)</div>
                <pre className="rounded-lg border border-slate-200 bg-slate-50 p-2.5 font-mono text-[10px] overflow-x-auto dark:border-slate-800 dark:bg-slate-950">
                  {JSON.stringify(selectedAudit.beforeSummary, null, 2)}
                </pre>
              </div>
            )}
            {selectedAudit.afterSummary && (
              <div>
                <div className="mb-1 font-semibold">变更后 (afterSummary)</div>
                <pre className="rounded-lg border border-slate-200 bg-slate-50 p-2.5 font-mono text-[10px] overflow-x-auto dark:border-slate-800 dark:bg-slate-950">
                  {JSON.stringify(selectedAudit.afterSummary, null, 2)}
                </pre>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
