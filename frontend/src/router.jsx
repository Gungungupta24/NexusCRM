// All routes in one place.
//
//   /                         landing (public)
//   /login, /register         public-only (logged-in users are redirected)
//   /forgot-password          ask for a reset email (public-only)
//   /reset-password#token=    choose a new password from the emailed link (public)
//   /invite/:token            invitation preview/accept (public, session-aware)
//   /app                      organization picker / redirect          [login]
//   /app/new                  organization setup                       [login]
//   /app/:organizationId      dashboard layout                         [login + member]
//     index                   dashboard
//     leads, leads/:leadId              leads (employees: assigned to them)
//     customers, customers/:customerId  customers (employees: their own)
//     deals, deals/:dealId              sales pipeline (employees: assigned to them)
//     tasks                             follow-up tasks (employees: assigned to them)
//     employees               employee management                      [ADMIN]
//     billing                 plan, upgrade and payment history        [ADMIN]
import { createBrowserRouter } from 'react-router'
import { FullPageSpinner } from './components/ui.jsx'
import { PublicOnly, RequireAuth, RequireRole } from './components/guards.jsx'
import { OrganizationLayout } from './layouts/OrganizationLayout.jsx'
import { AccountShell, AuthShell } from './layouts/Shells.jsx'
import { NotFoundPage, RouteErrorPage } from './pages/ErrorPages.jsx'
import { LandingPage } from './pages/LandingPage.jsx'
import { LoginPage } from './pages/LoginPage.jsx'
import { RegisterPage } from './pages/RegisterPage.jsx'

// Pages inside the app are downloaded when first opened (code splitting): the first visit loads
// only the public pages, and Recharts etc. come later. Vite makes one file per import() below.
const page = (load, name) => async () => ({ Component: (await load())[name] })

export const router = createBrowserRouter([
  {
    errorElement: <RouteErrorPage />,
    hydrateFallbackElement: <FullPageSpinner />, // first page view, while its code loads
    children: [
      { path: '/', element: <LandingPage /> },
      {
        element: <AuthShell />,
        children: [
          {
            element: <PublicOnly />,
            children: [
              { path: '/login', element: <LoginPage /> },
              { path: '/register', element: <RegisterPage /> },
              { path: '/forgot-password', lazy: page(() => import('./pages/ForgotPasswordPage.jsx'), 'ForgotPasswordPage') },
            ],
          },
          // Not public-only: the emailed link must work even where someone is logged in.
          { path: '/reset-password', lazy: page(() => import('./pages/ResetPasswordPage.jsx'), 'ResetPasswordPage') },
          { path: '/invite/:token', lazy: page(() => import('./pages/InvitePage.jsx'), 'InvitePage') },
        ],
      },
      {
        path: '/app',
        element: <RequireAuth />,
        children: [
          {
            element: <AccountShell />,
            children: [
              { index: true, lazy: page(() => import('./pages/OrganizationsPage.jsx'), 'OrganizationsPage') },
              { path: 'new', lazy: page(() => import('./pages/CreateOrganizationPage.jsx'), 'CreateOrganizationPage') },
            ],
          },
          {
            path: ':organizationId',
            element: <OrganizationLayout />,
            children: [
              { index: true, lazy: page(() => import('./pages/DashboardPage.jsx'), 'DashboardPage') },
              { path: 'leads', lazy: page(() => import('./pages/LeadsPage.jsx'), 'LeadsPage') },
              { path: 'leads/:leadId', lazy: page(() => import('./pages/LeadDetailPage.jsx'), 'LeadDetailPage') },
              { path: 'customers', lazy: page(() => import('./pages/CustomersPage.jsx'), 'CustomersPage') },
              { path: 'customers/:customerId', lazy: page(() => import('./pages/CustomerDetailPage.jsx'), 'CustomerDetailPage') },
              { path: 'deals', lazy: page(() => import('./pages/PipelinePage.jsx'), 'PipelinePage') },
              { path: 'deals/:dealId', lazy: page(() => import('./pages/DealDetailPage.jsx'), 'DealDetailPage') },
              { path: 'tasks', lazy: page(() => import('./pages/TasksPage.jsx'), 'TasksPage') },
              {
                element: <RequireRole roles={['ADMIN']} />,
                children: [
                  { path: 'employees', lazy: page(() => import('./pages/EmployeesPage.jsx'), 'EmployeesPage') },
                  { path: 'billing', lazy: page(() => import('./pages/BillingPage.jsx'), 'BillingPage') },
                ],
              },
              { path: '*', element: <NotFoundPage /> },
            ],
          },
        ],
      },
      { path: '*', element: <NotFoundPage /> },
    ],
  },
])
