import { createBrowserRouter, type RouteObject } from 'react-router';
import { AppLayout, BareLayout } from './Layout';
import NotFoundPage from './NotFoundPage';
import { appRoutes, bareRoutes } from './routes';

export const routeTree: RouteObject[] = [
  {
    path: '/',
    element: <AppLayout />,
    children: [...appRoutes, { path: '*', element: <NotFoundPage /> }],
  },
  { element: <BareLayout />, children: bareRoutes },
];

export function createAppRouter() {
  return createBrowserRouter(routeTree);
}
