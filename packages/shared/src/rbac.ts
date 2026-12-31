import type { UserRole } from './types.js';

export const ALL_PERMISSIONS = [
  'workspace:read',
  'workspace:write',
  'workspace:preset',
  'systems:read',
  'systems:write',
  'systems:advance',
  'systems:delete',
  'imports:read',
  'imports:write',
  'imports:commit',
  'imports:rollback',
  'integration:read',
  'integration:emit',
  'integration:reconcile',
  'integration:simulate',
  'analytics:read',
  'analytics:export',
  'ai:read',
  'ai:chat',
  'ai:propose',
  'ai:approve:low',
  'ai:approve:high',
  'ai:settings',
  'admin:users',
  'admin:audit',
  'admin:flags',
  'admin:service_accounts',
  'admin:system',
] as const;

export type Permission = (typeof ALL_PERMISSIONS)[number];

export const ROLE_LABELS: Record<UserRole, string> = {
  admin: '系统管理员',
  planner: '计划与供应链主管',
  supervisor: '车间与质量主管',
  viewer: '只读观察员',
};

export const ROLE_PERMISSIONS: Record<UserRole, readonly Permission[]> = {
  admin: [...ALL_PERMISSIONS],
  planner: [
    'workspace:read',
    'systems:read',
    'systems:write',
    'systems:advance',
    'imports:read',
    'imports:write',
    'imports:commit',
    'integration:read',
    'integration:emit',
    'integration:reconcile',
    'analytics:read',
    'analytics:export',
    'ai:read',
    'ai:chat',
    'ai:propose',
    'ai:approve:low',
  ],
  supervisor: [
    'workspace:read',
    'systems:read',
    'systems:write',
    'systems:advance',
    'imports:read',
    'integration:read',
    'integration:reconcile',
    'analytics:read',
    'ai:read',
    'ai:chat',
    'ai:propose',
    'ai:approve:low',
  ],
  viewer: [
    'workspace:read',
    'systems:read',
    'imports:read',
    'integration:read',
    'analytics:read',
    'analytics:export',
    'ai:read',
    'ai:chat',
  ],
};

export function hasPermission(role: UserRole, permission: string): boolean {
  const list = ROLE_PERMISSIONS[role];
  if (!list) return false;
  return (list as readonly string[]).includes(permission);
}

export function canApproveRisk(role: UserRole, riskLevel: 'low' | 'medium' | 'high'): boolean {
  if (riskLevel === 'high') {
    return hasPermission(role, 'ai:approve:high');
  }
  return hasPermission(role, 'ai:approve:low');
}
