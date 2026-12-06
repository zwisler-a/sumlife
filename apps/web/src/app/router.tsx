import { createBrowserRouter, type RouteObject } from 'react-router';
import { AppLayout, BareLayout } from './Layout';
import NotFoundPage from './NotFoundPage';
import { appRoutes, bareRoutes, title } from './routes';
import { RequireAuth } from '../features/auth/RequireAuth';

export const routeTree: RouteObject[] = [
  {
    path: '/',
    // T02: the main app requires a session and a finished onboarding
    element: (
      <RequireAuth>
        <AppLayout />
      </RequireAuth>
    ),
    children: [...appRoutes, { path: '*', element: <NotFoundPage />, handle: title('notFound') }],
  },
  { element: <BareLayout />, children: bareRoutes },
];

export function createAppRouter() {
  return createBrowserRouter(routeTree);
}
