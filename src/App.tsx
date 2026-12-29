import React from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider, useAuth } from './context/AuthContext';
import { Layout } from './components/Layout';
import { LoginPage } from './pages/LoginPage';
import { ParentHomePage } from './pages/ParentHomePage';
import { ParentChildrenPage } from './pages/ParentChildrenPage';
import { HomeDevotionPage } from './pages/HomeDevotionPage';
import { CheckinPage } from './pages/CheckinPage';
import { TeacherClassesPage, TeacherHomePage, TeacherJournalsPage } from './pages/TeacherPages';
import { AdminChildrenPage, AdminClassesPage, AdminDashboardPage } from './pages/AdminOpsPages';
import { AdminMaterialsPage, AdminReportsPage, AdminSettingsPage } from './pages/AdminConfigPages';
import { AccountPage, MessagesPage, NotificationsPage } from './pages/SharedPages';

function HomeRedirect() {
  const { user, loading } = useAuth();
  if (loading) return <div className="loading-block">Memuat aplikasi…</div>;
  if (!user) return <Navigate to="/login" replace />;
  if (user.roleNames.includes('ADMIN') || user.roleNames.includes('COORDINATOR')) return <Navigate to="/admin" replace />;
  if (user.roleNames.includes('TEACHER')) return <Navigate to="/teacher" replace />;
  if (user.roleNames.includes('CHECKIN_STAFF')) return <Navigate to="/checkin" replace />;
  return <Navigate to="/parent" replace />;
}

function Protected({ children }: { children: React.ReactNode }) {
  const { user, loading } = useAuth();
  if (loading) return <div className="loading-block">Memeriksa sesi…</div>;
  if (!user) return <Navigate to="/login" replace />;
  return <Layout>{children}</Layout>;
}

function PublicOnly({ children }: { children: React.ReactNode }) {
  const { user, loading } = useAuth();
  if (loading) return <div className="loading-block">Memuat aplikasi…</div>;
  if (user) return <HomeRedirect />;
  return <>{children}</>;
}

function AppRoutes() {
  return (
    <Routes>
      <Route path="/" element={<HomeRedirect />} />
      <Route path="/login" element={<PublicOnly><LoginPage /></PublicOnly>} />

      {/* Parent Portal */}
      <Route path="/parent" element={<Protected><ParentHomePage /></Protected>} />
      <Route path="/parent/children" element={<Protected><ParentChildrenPage /></Protected>} />
      <Route path="/parent/home-devotion" element={<Protected><HomeDevotionPage /></Protected>} />

      {/* Teacher Portal */}
      <Route path="/teacher" element={<Protected><TeacherHomePage /></Protected>} />
      <Route path="/teacher/classes" element={<Protected><TeacherClassesPage /></Protected>} />
      <Route path="/teacher/journals" element={<Protected><TeacherJournalsPage /></Protected>} />

      {/* Check-in Desk (minimum safety info only for CHECKIN_STAFF) */}
      <Route path="/checkin" element={<Protected><CheckinPage /></Protected>} />

      {/* Admin & Coordinator Portal */}
      <Route path="/admin" element={<Protected><AdminDashboardPage /></Protected>} />
      <Route path="/admin/children" element={<Protected><AdminChildrenPage /></Protected>} />
      <Route path="/admin/classes" element={<Protected><AdminClassesPage /></Protected>} />
      <Route path="/admin/materials" element={<Protected><AdminMaterialsPage /></Protected>} />
      <Route path="/admin/reports" element={<Protected><AdminReportsPage /></Protected>} />
      <Route path="/admin/settings" element={<Protected><AdminSettingsPage /></Protected>} />

      {/* Shared */}
      <Route path="/messages" element={<Protected><MessagesPage /></Protected>} />
      <Route path="/notifications" element={<Protected><NotificationsPage /></Protected>} />
      <Route path="/account" element={<Protected><AccountPage /></Protected>} />

      <Route path="*" element={<HomeRedirect />} />
    </Routes>
  );
}

export function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <AppRoutes />
      </BrowserRouter>
    </AuthProvider>
  );
}

export default App;
