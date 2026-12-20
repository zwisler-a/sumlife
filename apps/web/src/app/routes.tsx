import type { RouteObject } from 'react-router';
import TodayPage from '../features/today/TodayPage';
import ProgressPage from '../features/insights/ProgressPage';
import SettingsPage from '../features/settings/SettingsPage';
import LoginPage from '../features/auth/LoginPage';
import RegisterPage from '../features/auth/RegisterPage';
import OnboardingPage from '../features/onboarding/OnboardingPage';
import TargetsPage from '../features/settings/TargetsPage';
import HouseholdPage from '../features/settings/HouseholdPage';
import WeightPage from '../features/weight/WeightPage';
import CustomFoodPage from '../features/foods/CustomFoodPage';
import AccountPage from '../features/account/AccountPage';
import MembersPage from '../features/account/MembersPage';
import NutritionSettingsPage from '../features/profile/NutritionSettingsPage';
import HealthConnectPage from '../features/health-connect/HealthConnectPage';
import RemindersPage from '../features/push/RemindersPage';
import ActivitySettingsPage from '../features/activity/ActivitySettingsPage';
import TrainingDaysPage from '../features/training-days/TrainingDaysPage';
import WeightImportPage from '../features/import/WeightImportPage';
import ShareLinksPage from '../features/share/ShareLinksPage';
import ShareReportPage from '../features/share/ShareReportPage';
import ChatPage from '../features/chat/ChatPage';
import {
  LegacyRecipesRedirect,
  LegacyTemplatesRedirect,
  RecipesRoute,
} from './LegacyRecipesRedirect';
import OwnFoodsPage from '../features/foods/OwnFoodsPage';
import McpAccessPage from '../features/mcp/McpAccessPage';
import type { RouteHandle } from './DocumentTitle';
import type { Messages } from '../i18n/de';

/** Route handle with the page's document title key (WCAG 2.4.2, ADR-0056). */
export function title(page: Exclude<keyof Messages['titles'], 'format'>): RouteHandle {
  return { title: `titles.${page}` };
}

/**
 * Route registry. Additive edits only: append routes, never reorder others.
 * German paths are part of the UI (ADR-0008).
 */

/** Pages inside the main layout (header + bottom nav). */
export const appRoutes: RouteObject[] = [
  { index: true, element: <TodayPage />, handle: title('today') },
  // Rezepte from Mealie only (ADR-0089); old ?tab= links redirect inside RecipesRoute
  { path: 'rezepte', element: <RecipesRoute />, handle: title('recipes') },
  { path: 'fortschritt', element: <ProgressPage />, handle: title('progress') },
  { path: 'einstellungen', element: <SettingsPage />, handle: title('settings') },
  { path: 'einstellungen/ziele', element: <TargetsPage />, handle: title('targets') },
  { path: 'einstellungen/haushalt', element: <HouseholdPage />, handle: title('household') },
  { path: 'fortschritt/gewicht', element: <WeightPage />, handle: title('weight') },
  { path: 'lebensmittel/neu', element: <CustomFoodPage />, handle: title('foodNew') },
  { path: 'lebensmittel/:id', element: <CustomFoodPage />, handle: title('foodEdit') },
  { path: 'einstellungen/konto', element: <AccountPage />, handle: title('account') },
  { path: 'einstellungen/haushalt/mitglieder', element: <MembersPage />, handle: title('members') },
  {
    path: 'einstellungen/ernaehrung',
    element: <NutritionSettingsPage />,
    handle: title('nutrition'),
  },
  {
    path: 'einstellungen/health-connect',
    element: <HealthConnectPage />,
    handle: title('healthConnect'),
  },
  { path: 'einstellungen/erinnerungen', element: <RemindersPage />, handle: title('reminders') },
  {
    path: 'einstellungen/aktivitaet',
    element: <ActivitySettingsPage />,
    handle: title('activity'),
  },
  {
    path: 'einstellungen/trainingstage',
    element: <TrainingDaysPage />,
    handle: title('trainingDays'),
  },
  {
    path: 'fortschritt/gewicht/import',
    element: <WeightImportPage />,
    handle: title('weightImport'),
  },
  { path: 'einstellungen/teilen', element: <ShareLinksPage />, handle: title('share') },
  { path: 'assistent', element: <ChatPage />, handle: title('chat') },
  // own recipes were removed (ADR-0086); their deep links land on Rezepte (ADR-0089)
  {
    path: 'rezepte/*',
    element: <LegacyRecipesRedirect />,
    handle: { ...title('recipes'), redirect: true },
  },
  { path: 'einstellungen/ki-zugang', element: <McpAccessPage />, handle: title('mcp') },
  // ADR-0089: own foods moved to Einstellungen; the former Vorlagen page redirects
  { path: 'einstellungen/lebensmittel', element: <OwnFoodsPage />, handle: title('ownFoods') },
  {
    path: 'vorlagen',
    element: <LegacyTemplatesRedirect />,
    handle: { ...title('recipes'), redirect: true },
  },
];

/** Pages without navigation. */
export const bareRoutes: RouteObject[] = [
  { path: 'login', element: <LoginPage />, handle: title('login') },
  { path: 'registrieren', element: <RegisterPage />, handle: title('register') },
  { path: 'onboarding', element: <OnboardingPage />, handle: title('onboarding') },
  // T16: public read-only report (no session needed)
  { path: 'share/:token', element: <ShareReportPage />, handle: title('shareReport') },
];

export const paths = {
  today: '/',
  chat: '/assistent',
  recipes: '/rezepte',
  progress: '/fortschritt',
  settings: '/einstellungen',
  login: '/login',
  register: '/registrieren',
  onboarding: '/onboarding',
  settingsTargets: '/einstellungen/ziele',
  settingsHousehold: '/einstellungen/haushalt',
  weight: '/fortschritt/gewicht',
  customFoodNew: '/lebensmittel/neu',
  settingsAccount: '/einstellungen/konto',
  settingsMembers: '/einstellungen/haushalt/mitglieder',
  settingsNutrition: '/einstellungen/ernaehrung',
  settingsHealthConnect: '/einstellungen/health-connect',
  settingsReminders: '/einstellungen/erinnerungen',
  settingsActivity: '/einstellungen/aktivitaet',
  settingsTrainingDays: '/einstellungen/trainingstage',
  weightImport: '/fortschritt/gewicht/import',
  settingsShare: '/einstellungen/teilen',
  settingsMcp: '/einstellungen/ki-zugang',
  settingsFoods: '/einstellungen/lebensmittel',
} as const;
