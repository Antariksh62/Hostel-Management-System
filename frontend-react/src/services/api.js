import axios from 'axios';
import { requestStepUp } from './stepUp';

const api = axios.create({
    baseURL: import.meta.env.VITE_API_BASE_URL || 'http://localhost:5000/api',
    withCredentials: true,
    timeout: 20000,
});

const AUTH_SKIP_REFRESH_PATHS = [
    '/auth/login',
    '/auth/refresh',
    '/auth/logout',
    '/auth/register',
    '/auth/student/send-otp',
    '/auth/student/verify-otp',
];

let isRefreshing = false;
let refreshSubscribers = [];

function subscribeTokenRefresh(resolve, reject) {
    refreshSubscribers.push({ resolve, reject });
}

function onRefreshSuccess(newToken) {
    refreshSubscribers.forEach(({ resolve }) => resolve(newToken));
    refreshSubscribers = [];
}

function onRefreshFailure(error) {
    refreshSubscribers.forEach(({ reject }) => reject(error));
    refreshSubscribers = [];
}

function clearSessionAndRedirect(notice = null) {
    sessionStorage.removeItem('token');
    sessionStorage.removeItem('user');
    localStorage.removeItem('token');
    localStorage.removeItem('user');
    delete api.defaults.headers.Authorization;

    if (notice) {
        sessionStorage.setItem('revocation_notice', notice);
    }

    if (window.location.pathname !== '/' && window.location.pathname !== '/login' && window.location.pathname !== '/student-login') {
        window.location.href = '/';
    } else if (notice) {
        window.location.href = '/';
    }
}

// 🔥 REQUEST INTERCEPTOR - reads from sessionStorage (matches AuthContext)
api.interceptors.request.use(
    (config) => {
        if (!config.headers.Authorization) {
            const token = sessionStorage.getItem('token');
            if (token) {
                config.headers.Authorization = `Bearer ${token}`;
            }
        }
        if (!config.headers['X-Request-Id'] && typeof crypto !== 'undefined' && crypto.randomUUID) {
            config.headers['X-Request-Id'] = crypto.randomUUID();
        }
        // Allow longer upload window for multipart evidence/spreadsheet payloads
        if (config.data instanceof FormData && (!config.timeout || config.timeout < 120000)) {
            config.timeout = 120000;
        }
        return config;
    },
    (error) => Promise.reject(error)
);

// 🔥 RESPONSE INTERCEPTOR (single-flight refresh + revocation handling)
api.interceptors.response.use(
    (response) => response,
    async (error) => {
        const originalRequest = error.config;
        if (!error.response) {
            return Promise.reject(error);
        }

        const status = error.response.status;
        const code = error.response.data?.code;
        const requestUrl = String(originalRequest?.url || '');
        const isSignInRequest = /\/auth\/(?:login|student\/(?:send-otp|verify-otp))(?:[?#]|$)/.test(requestUrl);
        const isRevoked =
            (status === 403 && (code === 'ELIGIBILITY_REVOKED' || code === 'ACCOUNT_DEACTIVATED')) ||
            (status === 401 && code === 'SESSION_REVOKED');

        if (isRevoked && !isSignInRequest) {
            clearSessionAndRedirect(error.response.data?.message || 'Your session has been revoked.');
            return Promise.reject(error);
        }

        // Sensitive Main Admin actions: verify a fresh second factor, then retry the original request once
        if (status === 403 && code === 'STEPUP_MFA_REQUIRED' && originalRequest && !originalRequest._stepUpRetried) {
            originalRequest._stepUpRetried = true;
            try {
                await requestStepUp();
            } catch {
                return Promise.reject(error);
            }
            return api(originalRequest);
        }

        const shouldSkipRefresh = AUTH_SKIP_REFRESH_PATHS.some((p) => requestUrl.includes(p));

        if (status === 401 && originalRequest && !originalRequest._retry && !shouldSkipRefresh) {
            originalRequest._retry = true;

            if (isRefreshing) {
                return new Promise((resolve, reject) => {
                    subscribeTokenRefresh(
                        (newToken) => {
                            originalRequest.headers.Authorization = `Bearer ${newToken}`;
                            resolve(api(originalRequest));
                        },
                        (refreshErr) => reject(refreshErr)
                    );
                });
            }

            isRefreshing = true;
            try {
                const refreshRes = await api.post('/auth/refresh');
                const newToken = refreshRes.data?.token;
                if (!newToken) {
                    throw new Error('Refresh did not return a token');
                }
                sessionStorage.setItem('token', newToken);
                api.defaults.headers.Authorization = `Bearer ${newToken}`;
                onRefreshSuccess(newToken);
                originalRequest.headers.Authorization = `Bearer ${newToken}`;
                return api(originalRequest);
            } catch (refreshErr) {
                onRefreshFailure(refreshErr);
                clearSessionAndRedirect();
                return Promise.reject(refreshErr);
            } finally {
                isRefreshing = false;
            }
        }

        if (status === 401 && !shouldSkipRefresh) {
            clearSessionAndRedirect();
        }

        return Promise.reject(error);
    }
);

export default api;
