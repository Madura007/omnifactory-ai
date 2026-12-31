import { useEffect, useState, type FormEvent } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { AlertCircle, Cpu, Loader2, Lock, ShieldCheck, User } from 'lucide-react';
import { ApiError } from '../api/client';
import { usePlatform } from '../context/PlatformContext';

export function LoginPage() {
  const { user, appMode, login } = usePlatform();
  const navigate = useNavigate();
  const location = useLocation();
  const from = (location.state as { from?: { pathname?: string } } | null)?.from?.pathname || '/';

  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [requestId, setRequestId] = useState<string | null>(null);

  useEffect(() => {
    if (user) {
      navigate(from === '/login' ? '/' : from, { replace: true });
    }
  }, [user, from, navigate]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!username.trim() || !password) return;
    setSubmitting(true);
    setError(null);
    setRequestId(null);

    try {
      await login(username.trim(), password);
      navigate(from === '/login' ? '/' : from, { replace: true });
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.status === 429) {
          setError(`登录尝试过于频繁或账户已临时锁定：${err.message}`);
        } else {
          setError(err.message || '用户名或密码错误');
        }
        setRequestId(err.requestId ?? null);
      } else {
        setError(err instanceof Error ? err.message : '登录服务暂不可用');
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="of-grid-bg flex min-h-screen items-center justify-center bg-[var(--of-bg)] px-4 py-10 text-[var(--of-text)]">
      <div className="w-full max-w-md space-y-5">
        <div className="of-surface rounded-2xl p-7 shadow-xl">
          {/* Brand Header */}
          <div className="mb-6 flex items-center gap-3">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-cyan-500/40 bg-cyan-500/15 text-sky-600 dark:text-cyan-400">
              <Cpu className="h-6 w-6" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-lg font-semibold tracking-tight">OmniFactory AI</h1>
                <span
                  className={`rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold ${
                    appMode === 'demo'
                      ? 'border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-400'
                      : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                  }`}
                >
                  {appMode === 'demo' ? '演示沙箱' : '生产模式'}
                </span>
              </div>
              <p className="text-xs text-[var(--of-text-dim)]">
                模块化 16 系统工业操作系统 · 安全身份认证
              </p>
            </div>
          </div>

          <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
            <div>
              <label
                htmlFor="of-login-username"
                className="mb-1.5 block text-xs font-medium text-[var(--of-text-muted)]"
              >
                用户名
              </label>
              <div className="relative">
                <User className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[var(--of-text-dim)]" />
                <input
                  id="of-login-username"
                  name="username"
                  type="text"
                  autoComplete="username"
                  required
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="请输入账号"
                  className="w-full rounded-lg border border-[var(--of-border-strong)] bg-[var(--of-surface-elevated)] py-2.5 pr-3 pl-9 text-sm text-[var(--of-text)] outline-none placeholder:text-[var(--of-text-dim)] focus:border-cyan-500"
                />
              </div>
            </div>

            <div>
              <label
                htmlFor="of-login-password"
                className="mb-1.5 block text-xs font-medium text-[var(--of-text-muted)]"
              >
                密码
              </label>
              <div className="relative">
                <Lock className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[var(--of-text-dim)]" />
                <input
                  id="of-login-password"
                  name="password"
                  type="password"
                  autoComplete="current-password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="请输入密码"
                  className="w-full rounded-lg border border-[var(--of-border-strong)] bg-[var(--of-surface-elevated)] py-2.5 pr-3 pl-9 text-sm text-[var(--of-text)] outline-none placeholder:text-[var(--of-text-dim)] focus:border-cyan-500"
                />
              </div>
            </div>

            {error && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2.5 text-xs text-rose-600 dark:text-rose-300"
              >
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                <div className="min-w-0 flex-1">
                  <div>{error}</div>
                  {requestId && (
                    <div className="mt-1 font-mono text-[10px] opacity-80">
                      Request ID: {requestId}
                    </div>
                  )}
                </div>
              </div>
            )}

            <button
              type="submit"
              disabled={submitting || !username.trim() || !password}
              className="flex w-full items-center justify-center gap-2 rounded-lg bg-cyan-600 py-2.5 text-sm font-medium text-white transition-colors hover:bg-cyan-500 disabled:opacity-50"
            >
              {submitting ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <ShieldCheck className="h-4 w-4" />
              )}
              {submitting ? '正在验证身份…' : '安全登录'}
            </button>
          </form>

          <div className="mt-5 flex items-center justify-between border-t border-[var(--of-border)] pt-4 text-[11px] text-[var(--of-text-dim)]">
            <span>HttpOnly 会话 Cookie · 内存 CSRF 防护</span>
            <span className="font-mono">v1.0</span>
          </div>
        </div>

        {/* Demo mode guidance ONLY when backend explicitly reports appMode === 'demo' */}
        {appMode === 'demo' && (
          <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-xs text-amber-800 dark:text-amber-200">
            <div className="font-semibold">当前处于演示沙箱模式（APP_MODE=demo）</div>
            <p className="mt-1 text-[11px] leading-relaxed opacity-90">
              请在控制台查看首次启动时自动生成的演示账号与临时密码，或联系环境管理员获取测试凭据。生产模式下不会展示此提示。
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
