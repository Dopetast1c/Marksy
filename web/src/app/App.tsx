import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createBrowserRouter, createMemoryRouter, RouterProvider } from 'react-router';
import type { RouteObject } from 'react-router';
import { FinalsScreen } from '../features/finals/FinalsScreen';
import { MarksScreen } from '../features/marks/MarksScreen';
import { SubjectScreen } from '../features/subjects/SubjectScreen';
import { SubjectsScreen } from '../features/subjects/SubjectsScreen';
import { ConnectMatchScreen } from '../features/auth/ConnectMatchScreen';
import { LoginScreen } from '../features/auth/LoginScreen';
import { ChildScreen } from '../features/family/ChildScreen';
import { FamilyScreen } from '../features/family/FamilyScreen';
import { LookScreen } from '../features/look/LookScreen';
import { MoreScreen } from '../features/more/MoreScreen';
import { InboxScreen } from '../features/notifications/InboxScreen';
import { NotifySettingsScreen } from '../features/notifications/NotifySettingsScreen';
import { RuleEditScreen } from '../features/notifications/RuleEditScreen';
import { SyncScreen } from '../features/sync/SyncScreen';
import { EventsScreen } from '../features/overview/EventsScreen';
import { HomeScreen } from '../features/overview/HomeScreen';
import { PickScreen } from '../features/pick/PickScreen';
import { ScheduleScreen } from '../features/schedule/ScheduleScreen';
import { SchoolScreen } from '../features/school/SchoolScreen';
import { StudyScreen } from '../features/study/StudyScreen';
import { TagEditScreen } from '../features/tags/TagEditScreen';
import { TagsScreen } from '../features/tags/TagsScreen';
import { BASE } from '../lib/base';
import { Appearance } from './Appearance';
import { RequireAuth, RequireChild, Start } from './guards';

// Routes (docs/design.md 4). Everything but the login needs a session; every /s/:studentId screen needs a child this
// person sees. More (tabs.more), the screens under it and the inbox (notify.inbox.title) need no child.

export const routes: RouteObject[] = [
  { path: '/login', element: <LoginScreen /> },
  // an invite link (POST /api/family/invites returns /join/<code>)
  { path: '/join/:code', element: <LoginScreen /> },
  {
    element: <RequireAuth />,
    children: [
      { path: '/', element: <Start /> },
      { path: '/connect/matches', element: <ConnectMatchScreen /> },
      { path: '/pick', element: <PickScreen /> },
      { path: '/inbox', element: <InboxScreen /> },
      { path: '/more', element: <MoreScreen /> },
      { path: '/more/family', element: <FamilyScreen /> },
      { path: '/more/sync', element: <SyncScreen /> },
      { path: '/more/look', element: <LookScreen /> },
      { path: '/more/notifications', element: <NotifySettingsScreen /> },
      { path: '/more/notifications/new', element: <RuleEditScreen /> },
      { path: '/more/notifications/:ruleId', element: <RuleEditScreen /> },
      { path: '/more/tags', element: <TagsScreen /> },
      { path: '/more/tags/new', element: <TagEditScreen /> },
      { path: '/more/tags/:tagId', element: <TagEditScreen /> },
      { path: '/more/family/child/:studentId', element: <ChildScreen /> },
      {
        path: '/s/:studentId',
        element: <RequireChild />,
        children: [
          { index: true, element: <HomeScreen /> },
          { path: 'events', element: <EventsScreen /> },
          { path: 'marks', element: <MarksScreen /> },
          { path: 'finals', element: <FinalsScreen /> },
          { path: 'subjects', element: <SubjectsScreen /> },
          { path: 'subjects/:subjectId', element: <SubjectScreen /> },
          { path: 'schedule', element: <ScheduleScreen /> },
          { path: 'school', element: <SchoolScreen /> },
          { path: 'study', element: <StudyScreen /> },
        ],
      },
      { path: '*', element: <Start /> },
    ],
  },
];

export function newQueryClient() {
  // offlineFirst: a read is tried once even when the device says it is offline, so the service worker can answer it
  // with the data stored on the device (sw.ts); only retries wait for the network
  return new QueryClient({
    defaultOptions: { queries: { refetchOnWindowFocus: true, retry: 1, networkMode: 'offlineFirst' } },
  });
}

export function App({ client = newQueryClient(), at }: { client?: QueryClient; at?: string }) {
  // under BASE_PATH the router's paths stay the app's own ("/more"), the address bar shows "/marksy/more"
  const router = at
    ? createMemoryRouter(routes, { initialEntries: [at] })
    : createBrowserRouter(routes, { basename: BASE || '/' });
  return (
    <QueryClientProvider client={client}>
      <Appearance />
      <RouterProvider router={router} />
    </QueryClientProvider>
  );
}
