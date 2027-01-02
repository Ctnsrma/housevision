import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { BrowserRouter, Navigate, Outlet, Route, Routes, useLocation } from 'react-router-dom';
import { ApiError, useSession } from '../shared/api';
import { Spinner } from '../shared/ui';
import { AppHeader } from '../widgets/AppHeader';
import { ForgotPasswordPage, LoginPage, RegisterPage, ResetPasswordPage, VerifyEmailPage } from '../features/auth/pages';
import { ProjectsPage } from '../pages/ProjectsPage';
import { ProjectPage } from '../pages/ProjectPage';
import { DesignPage } from '../pages/DesignPage';
import { EstimatePage } from '../pages/EstimatePage';
import { EstimateComparePage } from '../pages/EstimateComparePage';
import { NotFoundPage } from '../pages/NotFoundPage';
import { AdminPage } from '../pages/AdminPage';
import { AccountPage } from '../pages/AccountPage';
import { NotificationsPage, UnsubscribePage } from '../pages/NotificationsPage';
import { BillingPage, SandboxCheckoutPage } from '../pages/BillingPage';
import { SharedPage } from '../pages/SharedPage';
import { LandingPage } from '../pages/landing/LandingPage';

export function createQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: {
        // Client errors will not change on retry; network and server errors get two more tries.
        retry: (n, e) => !(e instanceof ApiError && e.status >= 400 && e.status < 500) && n < 2,
        refetchOnWindowFocus: false,
      },
    },
  });
}

function RequireAuth() {
  const status = useSession(s => s.status);
  const location = useLocation();
  if (status === 'unknown') return <Spinner label="Signing in" />;
  if (status === 'anonymous') return <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />;
  return <><AppHeader /><Outlet /></>;
}

/** The front door: the landing page for visitors, the projects list for people signed in. */
function Home() {
  const status = useSession(s => s.status);
  if (status === 'unknown') return <Spinner label="Loading" />;
  return status === 'authenticated' ? <Navigate to="/projects" replace /> : <LandingPage />;
}

function GuestOnly({ children }: { children: ReactNode }) {
  const status = useSession(s => s.status);
  if (status === 'unknown') return <Spinner label="Loading" />;
  return status === 'authenticated' ? <Navigate to="/projects" replace /> : <>{children}</>;
}

export function AppRoutes() {
  return (
    <Routes>
      <Route path="/login" element={<GuestOnly><LoginPage /></GuestOnly>} />
      <Route path="/register" element={<GuestOnly><RegisterPage /></GuestOnly>} />
      <Route path="/forgot-password" element={<ForgotPasswordPage />} />
      <Route path="/reset-password" element={<ResetPasswordPage />} />
      <Route path="/verify-email" element={<VerifyEmailPage />} />
      <Route path="/unsubscribe" element={<UnsubscribePage />} />
      <Route path="/s/:token" element={<SharedPage />} />
      <Route path="/" element={<Home />} />
      <Route element={<RequireAuth />}>
        <Route path="/projects" element={<ProjectsPage />} />
        <Route path="/projects/:projectId" element={<ProjectPage />} />
        <Route path="/designs/:designId" element={<DesignPage />} />
        <Route path="/estimates/compare" element={<EstimateComparePage />} />
        <Route path="/estimates/:estimateId" element={<EstimatePage />} />
        <Route path="/admin/*" element={<AdminPage />} />
        <Route path="/account" element={<AccountPage />} />
        <Route path="/notifications" element={<NotificationsPage />} />
        <Route path="/billing" element={<BillingPage />} />
        <Route path="/billing/checkout/:providerOrderId" element={<SandboxCheckoutPage />} />
        <Route path="*" element={<NotFoundPage />} />
      </Route>
    </Routes>
  );
}

export function App({ queryClient = createQueryClient() }: { queryClient?: QueryClient }) {
  return (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <AppRoutes />
      </BrowserRouter>
    </QueryClientProvider>
  );
}
