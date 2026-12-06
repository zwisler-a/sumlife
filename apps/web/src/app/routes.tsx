import type { RouteObject } from 'react-router';
import TodayPage from '../features/today/TodayPage';
import RecipesPage from '../features/recipes/RecipesPage';
import ProgressPage from '../features/insights/ProgressPage';
import SettingsPage from '../features/settings/SettingsPage';
import LoginPage from '../features/auth/LoginPage';
import RegisterPage from '../features/auth/RegisterPage';
import OnboardingPage from '../features/onboarding/OnboardingPage';
import TargetsPage from '../features/settings/TargetsPage';
import HouseholdPage from '../features/settings/HouseholdPage';
import WeightPage from '../features/weight/WeightPage';
import RecipeEditorPage from '../features/recipes/RecipeEditorPage';
import CustomFoodPage from '../features/foods/CustomFoodPage';
import AccountPage from '../features/account/AccountPage';
import MembersPage from '../features/account/MembersPage';
import NutritionSettingsPage from '../features/profile/NutritionSettingsPage';
import HealthConnectPage from '../features/health-connect/HealthConnectPage';
import RemindersPage from '../features/push/RemindersPage';
import ActivitySettingsPage from '../features/activity/ActivitySettingsPage';
import TrainingDaysPage from '../features/training-days/TrainingDaysPage';
import WeightImportPage from '../features/import/WeightImportPage';
import RecipeImportPage from '../features/import/RecipeImportPage';
import ShareLinksPage from '../features/share/ShareLinksPage';
import ShareReportPage from '../features/share/ShareReportPage';

/**
 * Route registry. Additive edits only: append routes, never reorder others.
 * German paths are part of the UI (ADR-0008).
 */

/** Pages inside the main layout (header + bottom nav). */
export const appRoutes: RouteObject[] = [
  { index: true, element: <TodayPage /> },
  { path: 'rezepte', element: <RecipesPage /> },
  { path: 'fortschritt', element: <ProgressPage /> },
  { path: 'einstellungen', element: <SettingsPage /> },
  { path: 'einstellungen/ziele', element: <TargetsPage /> },
  { path: 'einstellungen/haushalt', element: <HouseholdPage /> },
  { path: 'fortschritt/gewicht', element: <WeightPage /> },
  { path: 'rezepte/neu', element: <RecipeEditorPage /> },
  { path: 'rezepte/:id', element: <RecipeEditorPage /> },
  { path: 'lebensmittel/neu', element: <CustomFoodPage /> },
  { path: 'lebensmittel/:id', element: <CustomFoodPage /> },
  { path: 'einstellungen/konto', element: <AccountPage /> },
  { path: 'einstellungen/haushalt/mitglieder', element: <MembersPage /> },
  { path: 'einstellungen/ernaehrung', element: <NutritionSettingsPage /> },
  { path: 'einstellungen/health-connect', element: <HealthConnectPage /> },
  { path: 'einstellungen/erinnerungen', element: <RemindersPage /> },
  { path: 'einstellungen/aktivitaet', element: <ActivitySettingsPage /> },
  { path: 'einstellungen/trainingstage', element: <TrainingDaysPage /> },
  { path: 'fortschritt/gewicht/import', element: <WeightImportPage /> },
  { path: 'rezepte/import', element: <RecipeImportPage /> },
  { path: 'einstellungen/teilen', element: <ShareLinksPage /> },
];

/** Pages without navigation. */
export const bareRoutes: RouteObject[] = [
  { path: 'login', element: <LoginPage /> },
  { path: 'registrieren', element: <RegisterPage /> },
  { path: 'onboarding', element: <OnboardingPage /> },
  // T16: public read-only report (no session needed)
  { path: 'share/:token', element: <ShareReportPage /> },
];

export const paths = {
  today: '/',
  recipes: '/rezepte',
  progress: '/fortschritt',
  settings: '/einstellungen',
  login: '/login',
  register: '/registrieren',
  onboarding: '/onboarding',
  settingsTargets: '/einstellungen/ziele',
  settingsHousehold: '/einstellungen/haushalt',
  weight: '/fortschritt/gewicht',
  recipeNew: '/rezepte/neu',
  customFoodNew: '/lebensmittel/neu',
  settingsAccount: '/einstellungen/konto',
  settingsMembers: '/einstellungen/haushalt/mitglieder',
  settingsNutrition: '/einstellungen/ernaehrung',
  settingsHealthConnect: '/einstellungen/health-connect',
  settingsReminders: '/einstellungen/erinnerungen',
  settingsActivity: '/einstellungen/aktivitaet',
  settingsTrainingDays: '/einstellungen/trainingstage',
  weightImport: '/fortschritt/gewicht/import',
  recipeImport: '/rezepte/import',
  settingsShare: '/einstellungen/teilen',
} as const;
