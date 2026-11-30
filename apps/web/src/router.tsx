import { createRootRoute, createRoute, createRouter, Outlet } from '@tanstack/react-router';
import { AppLayout } from './components/layout';
import { ActivityPage } from './pages/activity';
import { AllExpensesPage } from './pages/all-expenses';
import { ChartsPage } from './pages/charts';
import { DashboardPage } from './pages/dashboard';
import { FriendPage } from './pages/friend';
import { FriendsPage } from './pages/friends';
import { GroupPage } from './pages/group';
import { GroupsPage } from './pages/groups';
import { InvitePage } from './pages/invite';
import { PrivacyPage, TermsPage } from './pages/legal';
import { NotFoundPage } from './pages/not-found';
import { ReceiptPage } from './pages/receipt';
import { SettingsPage } from './pages/settings';
import { SignInPage } from './pages/sign-in';

const rootRoute = createRootRoute({ component: Outlet, notFoundComponent: NotFoundPage });

const signIn = createRoute({ getParentRoute: () => rootRoute, path: '/signin', component: SignInPage });
const invite = createRoute({ getParentRoute: () => rootRoute, path: '/invite/$token', component: InvitePage });
// Public: the stores, Google sign-in and Stripe link here.
const terms = createRoute({ getParentRoute: () => rootRoute, path: '/terms', component: TermsPage });
const privacy = createRoute({ getParentRoute: () => rootRoute, path: '/privacy', component: PrivacyPage });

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

const routeTree = rootRoute.addChildren([
  signIn,
  invite,
  terms,
  privacy,
  app.addChildren([dashboard, groups, group, friends, friend, activity, all, charts, receipt, settings]),
]);

export const router = createRouter({ routeTree, defaultPreload: 'intent', scrollRestoration: true });

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}
