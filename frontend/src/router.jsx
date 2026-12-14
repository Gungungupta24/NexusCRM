// All routes in one place.
//
//   /                         landing (public)
//   /login, /register         public-only (logged-in users are redirected)
//   /invite/:token            invitation preview/accept (public, session-aware)
//   /app                      organization picker / redirect          [login]
//   /app/new                  organization setup                       [login]
//   /app/:organizationId      dashboard layout                         [login + member]
//     index                   dashboard
//     employees               employee management                      [ADMIN]
import { createBrowserRouter } from 'react-router'
import { PublicOnly, RequireAuth, RequireRole } from './components/guards.jsx'
import { OrganizationLayout } from './layouts/OrganizationLayout.jsx'
import { AccountShell, AuthShell } from './layouts/Shells.jsx'
import { CreateOrganizationPage } from './pages/CreateOrganizationPage.jsx'
import { DashboardPage } from './pages/DashboardPage.jsx'
import { EmployeesPage } from './pages/EmployeesPage.jsx'
import { NotFoundPage, RouteErrorPage } from './pages/ErrorPages.jsx'
import { InvitePage } from './pages/InvitePage.jsx'
import { LandingPage } from './pages/LandingPage.jsx'
import { LoginPage } from './pages/LoginPage.jsx'
import { OrganizationsPage } from './pages/OrganizationsPage.jsx'
import { RegisterPage } from './pages/RegisterPage.jsx'

export const router = createBrowserRouter([
  {
    errorElement: <RouteErrorPage />,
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
            ],
          },
          { path: '/invite/:token', element: <InvitePage /> },
        ],
      },
      {
        path: '/app',
        element: <RequireAuth />,
        children: [
          {
            element: <AccountShell />,
            children: [
              { index: true, element: <OrganizationsPage /> },
              { path: 'new', element: <CreateOrganizationPage /> },
            ],
          },
          {
            path: ':organizationId',
            element: <OrganizationLayout />,
            children: [
              { index: true, element: <DashboardPage /> },
              {
                element: <RequireRole roles={['ADMIN']} />,
                children: [{ path: 'employees', element: <EmployeesPage /> }],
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
