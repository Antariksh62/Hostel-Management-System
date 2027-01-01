// Frontend mirror of backend clearance rules (backend/utils/antiRaggingAccess.js, middleware/auth.js).
// UI guards only — the backend remains the enforcement point.
const upper = (list) => (Array.isArray(list) ? list.map((p) => String(p).toUpperCase()) : []);

const SYSTEM_ROLES = ['MAIN_ADMIN', 'INCHARGE', 'HEADWARDEN', 'WARDEN', 'STAFF', 'STUDENT', 'SECURITY', 'ANTI_RAGGING', 'WIFI_INCHARGE'];

// Mirrors backend services/accessPolicy.js portal capabilities (custom roles are routed by capability)
const CAPABILITY_PORTALS = [
  ['DASHBOARD:INCHARGE', '/incharge-dashboard'],
  ['DASHBOARD:HEAD_WARDEN', '/headwarden-dashboard'],
  ['DASHBOARD:WARDEN', '/admin-dashboard'],
  ['DASHBOARD:WIFI', '/wifi-dashboard'],
  ['DASHBOARD:STAFF', '/staff-dashboard'],
];

export const isCustomRole = (user) => Boolean(user?.role) && !SYSTEM_ROLES.includes(user.role);

/** Custom roles may enter a portal when Main Admin composed the matching capability into their role/grants. */
export const hasCapability = (user, capability) => isCustomRole(user) && upper(user.permissions).includes(String(capability).toUpperCase());

export function hasAntiRaggingAccess(user) {
  if (!user || upper(user.revokedPermissions).includes('ANTIRAGGING:VIEW')) return false;
  return (
    user.role === 'MAIN_ADMIN' ||
    user.role === 'INCHARGE' ||
    upper(user.dashboardPermissions).includes('ANTI_RAGGING') ||
    upper(user.grantedPermissions).includes('ANTIRAGGING:VIEW')
  );
}

/** Landing page for a signed-in user (used after login and when a route guard rejects). */
export function getHomeRoute(user) {
  if (!user) return '/';
  const perms = upper(user.dashboardPermissions);
  if (user.role === 'MAIN_ADMIN') return '/main-admin-dashboard';
  if (user.role === 'SECURITY' || perms.includes('SECURITY')) return '/security-dashboard';
  if (user.role !== 'INCHARGE' && (user.role === 'ANTI_RAGGING' || perms.includes('ANTI_RAGGING')) &&
      hasAntiRaggingAccess(user)) return '/anti-ragging-dashboard';
  if (user.role === 'WIFI_INCHARGE') return '/wifi-dashboard';
  if (user.role === 'HEADWARDEN') return '/headwarden-dashboard';
  if (user.role === 'INCHARGE') return '/incharge-dashboard';
  if (user.role === 'WARDEN') return '/admin-dashboard';
  if (user.role === 'STAFF') return '/staff-dashboard';
  if (user.role === 'ANTI_RAGGING') return '/no-access';
  if (isCustomRole(user)) {
    const portal = CAPABILITY_PORTALS.find(([cap]) => hasCapability(user, cap));
    return portal ? portal[1] : '/no-access';
  }
  return '/student-dashboard';
}

export function hasSecurityAccess(user) {
  if (!user) return false;
  return (
    ['MAIN_ADMIN', 'INCHARGE', 'HEADWARDEN', 'SECURITY'].includes(user.role) ||
    upper(user.dashboardPermissions).includes('SECURITY')
  );
}
