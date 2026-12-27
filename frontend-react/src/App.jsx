import React, { useContext } from 'react';
import { BrowserRouter as Router, Routes, Route, Navigate } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Toaster } from '@/components/ui/sonner';
import { AuthContext } from '@/context/AuthContext';
import { SocketProvider } from '@/context/SocketContext';
import { getHomeRoute, hasAntiRaggingAccess, hasSecurityAccess, hasCapability } from '@/lib/clearance';
import StepUpDialog from '@/components/admin/StepUpDialog';
import ErrorBoundary from '@/components/common/ErrorBoundary';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      refetchOnWindowFocus: false,
      staleTime: 1000 * 30, // 30 seconds
    },
  },
});

if (typeof window !== 'undefined') {
  window.addEventListener('hms:logout', () => {
    queryClient.cancelQueries();
    queryClient.clear();
  });
}

// Authentication Pages
import Login from './pages/Login';
import StudentLogin from './pages/StudentLogin';
import Register from './pages/Register';

// Code-Split Lazy Loaded Dashboard & Module Components
const InchargeDashboard = React.lazy(() => import('./pages/InchargeDashboard'));

const StudentLayout = React.lazy(() => import('./pages/student/StudentLayout'));
const StudentHome = React.lazy(() => import('./pages/student/StudentHome'));
const StudentComplaints = React.lazy(() => import('./pages/student/StudentComplaints'));
const StudentRoom = React.lazy(() => import('./pages/student/StudentRoom'));
const StudentProfile = React.lazy(() => import('./pages/student/StudentProfile'));

const StaffLayout = React.lazy(() => import('./pages/staff/StaffLayout'));
const StaffWork = React.lazy(() => import('./pages/staff/StaffWork'));
const StaffHeatmap = React.lazy(() => import('./pages/staff/StaffHeatmap'));
const StaffHistory = React.lazy(() => import('./pages/staff/StaffHistory'));
const StaffProfile = React.lazy(() => import('./pages/staff/StaffProfile'));

const WardenLayout = React.lazy(() => import('./pages/warden/WardenLayout'));
const WardenOverview = React.lazy(() => import('./pages/warden/WardenOverview'));
const WardenComplaints = React.lazy(() => import('./pages/warden/WardenComplaints'));
const WardenRooms = React.lazy(() => import('./pages/warden/WardenRooms'));
const WardenStaff = React.lazy(() => import('./pages/warden/WardenStaff'));
const WardenServiceMonitor = React.lazy(() => import('./pages/warden/WardenServiceMonitor'));
const ResidentManagement = React.lazy(() => import('./pages/residents/ResidentManagement'));
const HeadWardenLayout = React.lazy(() => import('./pages/headwarden/HeadWardenLayout'));
const StaffPerformanceAnalytics = React.lazy(() => import('./components/analytics/StaffPerformanceAnalytics'));
const StudentAdmissionModule = React.lazy(() => import('./components/admissions/StudentAdmissionModule'));
const WifiInchargeDashboard = React.lazy(() => import('./pages/wifi/WifiInchargeDashboard'));
const MainAdminDashboard = React.lazy(() => import('./pages/admin/MainAdminDashboard'));
const SecurityDashboard = React.lazy(() => import('./pages/security/SecurityDashboard'));
const AntiRaggingDashboard = React.lazy(() => import('./pages/antiragging/AntiRaggingDashboard'));

// `access` gates clearance-based portals (Security / Anti-Ragging) by user grants rather than role;
// `capability` admits custom roles that Main Admin composed with the portal's capability
const PrivateRoute = ({ children, allowedRoles, access, capability }) => {
    const { user, loading } = useContext(AuthContext);

    if (loading) return <div className="loader">Loading...</div>;

    if (!user) return <Navigate to="/" />;

    if (access) {
        return access(user) ? children : <Navigate to={getHomeRoute(user)} />;
    }

    if (allowedRoles && !allowedRoles.includes(user.role)) {
        if (user.role === 'MAIN_ADMIN' && allowedRoles.some(r => ['HEADWARDEN', 'WARDEN', 'INCHARGE', 'STAFF', 'WIFI_INCHARGE'].includes(r))) {
            return children;
        }
        if (capability && hasCapability(user, capability)) return children;
        return <Navigate to={getHomeRoute(user)} />;
    }

    return children;
};

const NoAccess = () => {
    const { user, logout } = useContext(AuthContext);
    return (
        <div className="min-h-screen flex items-center justify-center p-6 bg-slate-50 dark:bg-slate-900">
            <div className="max-w-md text-center space-y-3">
                <h1 className="text-lg font-bold text-slate-900 dark:text-white">No portal assigned yet</h1>
                <p className="text-sm text-slate-600 dark:text-slate-400">
                    Your role ({user?.role}) does not include access to any dashboard. Please contact the Main Administrator.
                </p>
                <button type="button" onClick={logout} className="text-sm text-blue-600 hover:underline cursor-pointer">Sign out</button>
            </div>
        </div>
    );
};

const App = () => {
    const { user, loading } = useContext(AuthContext);

    if (loading) return <div className="loader">Loading...</div>;

    const getDefaultRoute = () => getHomeRoute(user);

    return (
        <ErrorBoundary>
        <QueryClientProvider client={queryClient}>
            <SocketProvider>
                <Router>
                    <React.Suspense fallback={
                        <div className="min-h-screen flex flex-col items-center justify-center bg-slate-50 dark:bg-slate-900 text-slate-500">
                            <div className="w-8 h-8 border-4 border-blue-600 border-t-transparent rounded-full animate-spin mb-3"></div>
                            <span className="text-sm font-medium">Loading view...</span>
                        </div>
                    }>
                        <Routes>
                        {/* Auth Entry */}
                        <Route path="/" element={user ? <Navigate to={getDefaultRoute()} /> : <Login />} />
                        <Route path="/login" element={user ? <Navigate to={getDefaultRoute()} /> : <Login />} />
                        <Route path="/student-login" element={user ? <Navigate to={getDefaultRoute()} /> : <StudentLogin />} />
                        <Route path="/register" element={<Register />} />
                        
                        {/* Student Portal (Nested subroutes) */}
                        <Route path="/student-dashboard" element={
                            <PrivateRoute allowedRoles={['STUDENT']}>
                                <StudentLayout />
                            </PrivateRoute>
                        }>
                            <Route index element={<StudentHome />} />
                            <Route path="complaints" element={<StudentComplaints />} />
                            <Route path="room" element={<StudentRoom />} />
                            <Route path="profile" element={<StudentProfile />} />
                        </Route>

                        {/* Head Warden Portal (EXCLUSIVE TO HEADWARDEN) */}
                        <Route path="/headwarden-dashboard" element={
                            <PrivateRoute allowedRoles={['HEADWARDEN']} capability="DASHBOARD:HEAD_WARDEN">
                                <HeadWardenLayout />
                            </PrivateRoute>
                        }>
                            <Route index element={<WardenOverview />} />
                            <Route path="admissions" element={
                                <React.Suspense fallback={<div className="p-8 text-center text-slate-500 font-medium">Loading Student Admissions Module...</div>}>
                                    <StudentAdmissionModule />
                                </React.Suspense>
                            } />
                            <Route path="complaints" element={<WardenComplaints />} />
                            <Route path="residents" element={<ResidentManagement />} />
                            <Route path="rooms" element={<WardenRooms />} />
                            <Route path="staff" element={<WardenStaff />} />
                            <Route path="services" element={<WardenServiceMonitor />} />
                            <Route path="staff-performance" element={<StaffPerformanceAnalytics />} />
                        </Route>

                        {/* Warden & In-Charge Portal (Nested subroutes) */}
                        <Route path="/admin-dashboard" element={
                            <PrivateRoute allowedRoles={['WARDEN', 'INCHARGE']} capability="DASHBOARD:WARDEN">
                                <WardenLayout />
                            </PrivateRoute>
                        }>
                            <Route index element={<WardenOverview />} />
                            <Route path="complaints" element={<WardenComplaints />} />
                            <Route path="residents" element={<ResidentManagement />} />
                            <Route path="rooms" element={<WardenRooms />} />
                            <Route path="staff" element={<WardenStaff />} />
                            <Route path="services" element={<WardenServiceMonitor />} />
                            <Route path="staff-performance" element={<StaffPerformanceAnalytics />} />
                        </Route>

                        {/* Staff Portal (Nested subroutes) */}
                        <Route path="/staff-dashboard" element={
                            <PrivateRoute allowedRoles={['STAFF']} capability="DASHBOARD:STAFF">
                                <StaffLayout />
                            </PrivateRoute>
                        }>
                            <Route index element={<StaffWork />} />
                            <Route path="heatmap" element={<StaffHeatmap />} />
                            <Route path="history" element={<StaffHistory />} />
                            <Route path="profile" element={<StaffProfile />} />
                        </Route>

                        {/* Dedicated Wi-Fi In-Charge Specialist Portal */}
                        <Route path="/main-admin-dashboard" element={
                            <PrivateRoute allowedRoles={['MAIN_ADMIN']}>
                                <MainAdminDashboard />
                            </PrivateRoute>
                        } />

                        <Route path="/security-dashboard" element={
                            <PrivateRoute access={hasSecurityAccess}>
                                <SecurityDashboard />
                            </PrivateRoute>
                        } />

                        <Route path="/anti-ragging-dashboard" element={
                            <PrivateRoute access={hasAntiRaggingAccess}>
                                <AntiRaggingDashboard />
                            </PrivateRoute>
                        } />

                        {/* Mirrors wifiInchargeOnlyMiddleware: WIFI_INCHARGE (+ MAIN_ADMIN via PrivateRoute) */}
                        <Route path="/wifi-dashboard" element={
                            <PrivateRoute allowedRoles={['WIFI_INCHARGE']} capability="DASHBOARD:WIFI">
                                <WifiInchargeDashboard />
                            </PrivateRoute>
                        } />

                        {/* Route aliases */}
                        <Route path="/student/*" element={<Navigate to="/student-dashboard" replace />} />
                        <Route path="/warden/*" element={<Navigate to="/admin-dashboard" replace />} />
                        <Route path="/headwarden/*" element={<Navigate to="/headwarden-dashboard" replace />} />
                        <Route path="/staff/*" element={<Navigate to="/staff-dashboard" replace />} />
                        <Route path="/wifi/*" element={<Navigate to="/wifi-dashboard" replace />} />

                        {/* Incharge / HOIDSS Portal (PROTECTED) */}
                        <Route path="/incharge-dashboard" element={
                            <PrivateRoute allowedRoles={['INCHARGE']} capability="DASHBOARD:INCHARGE">
                                <InchargeDashboard />
                            </PrivateRoute>
                        } />
                        <Route path="/incharge-dashboard/admissions" element={
                            <PrivateRoute allowedRoles={['INCHARGE']} capability="DASHBOARD:INCHARGE">
                                <InchargeDashboard />
                            </PrivateRoute>
                        } />

                        <Route path="/no-access" element={user ? <NoAccess /> : <Navigate to="/" />} />
                    </Routes>
                    </React.Suspense>
                    <Toaster richColors position="top-right" />
                    {user?.role === 'MAIN_ADMIN' && <StepUpDialog />}
                </Router>
            </SocketProvider>
        </QueryClientProvider>
        </ErrorBoundary>
    );
};

export default App;
