import { createRootRoute, createRoute, createRouter, lazyRouteComponent, Outlet } from '@tanstack/react-router';
import { AppLayout } from './components/layout';
import { ActivityPage } from './pages/activity';
import { DashboardPage } from './pages/dashboard';
import { FriendPage } from './pages/friend';
import { FriendsPage } from './pages/friends';
import { GroupPage } from './pages/group';
import { GroupsPage } from './pages/groups';
import { NotFoundPage } from './pages/not-found';

// Pages people open less often load on first visit, so the first screen is faster.
// Sign-in is one of them: someone who is signed in never needs the passkey code.
const SignInPage = lazyRouteComponent(() => import('./pages/sign-in'), 'SignInPage');
const InvitePage = lazyRouteComponent(() => import('./pages/invite'), 'InvitePage');
const TermsPage = lazyRouteComponent(() => import('./pages/legal'), 'TermsPage');
const PrivacyPage = lazyRouteComponent(() => import('./pages/legal'), 'PrivacyPage');
const DeleteAccountPage = lazyRouteComponent(() => import('./pages/legal'), 'DeleteAccountPage');
const AllExpensesPage = lazyRouteComponent(() => import('./pages/all-expenses'), 'AllExpensesPage');
const ChartsPage = lazyRouteComponent(() => import('./pages/charts'), 'ChartsPage');
const ReceiptPage = lazyRouteComponent(() => import('./pages/receipt'), 'ReceiptPage');
const SettingsPage = lazyRouteComponent(() => import('./pages/settings'), 'SettingsPage');
const AdminPage = lazyRouteComponent(() => import('./pages/admin'), 'AdminPage');

const rootRoute = createRootRoute({ component: Outlet, notFoundComponent: NotFoundPage });

const signIn = createRoute({ getParentRoute: () => rootRoute, path: '/signin', component: SignInPage });
const invite = createRoute({ getParentRoute: () => rootRoute, path: '/invite/$token', component: InvitePage });
// Public: the stores, Google sign-in and Stripe link here.
const terms = createRoute({ getParentRoute: () => rootRoute, path: '/terms', component: TermsPage });
const privacy = createRoute({ getParentRoute: () => rootRoute, path: '/privacy', component: PrivacyPage });
const deleteAccount = createRoute({ getParentRoute: () => rootRoute, path: '/delete-account', component: DeleteAccountPage });

/** Everything behind sign-in shares the app layout (sidebar, tab bar, add button). */
const app = createRoute({ getParentRoute: () => rootRoute, id: 'app', component: AppLayout });

const dashboard = createRoute({ getParentRoute: () => app, path: '/', component: DashboardPage });
const groups = createRoute({ getParentRoute: () => app, path: '/groups', component: GroupsPage });
const group = createRoute({ getParentRoute: () => app, path: '/groups/$groupId', component: GroupPage });
const friends = createRoute({ getParentRoute: () => app, path: '/friends', component: FriendsPage });
const friend = createRoute({ getParentRoute: () => app, path: '/friends/$friendId', component: FriendPage });
const activity = createRoute({ getParentRoute: () => app, path: '/activity', component: ActivityPage });
const all = createRoute({ getParentRoute: () => app, path: '/expenses', component: AllExpensesPage });
const settings = createRoute({ getParentRoute: () => app, path: '/settings', component: SettingsPage });
const charts = createRoute({ getParentRoute: () => app, path: '/charts', component: ChartsPage });
const receipt = createRoute({ getParentRoute: () => app, path: '/receipts/$receiptId', component: ReceiptPage });
// Operator only: the page shows "not found" to anyone who is not an admin.
const adminPage = createRoute({ getParentRoute: () => app, path: '/admin', component: AdminPage });

const routeTree = rootRoute.addChildren([
  signIn,
  invite,
  terms,
  privacy,
  deleteAccount,
  app.addChildren([dashboard, groups, group, friends, friend, activity, all, charts, receipt, settings, adminPage]),
]);

export const router = createRouter({ routeTree, defaultPreload: 'intent', scrollRestoration: true });

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}
