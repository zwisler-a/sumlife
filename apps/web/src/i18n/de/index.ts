// German UI strings. One file per feature; register new files here additively (append only).
import { common } from './common';
import { nav } from './nav';
import { pages } from './pages';
import { addSheet } from './addSheet';
import { sync } from './sync';
import { barcode } from './barcode';
import { auth } from './auth';
import { onboarding } from './onboarding';
import { settings } from './settings';
import { search } from './search';
import { account } from './account';

export const de = {
  common,
  nav,
  pages,
  addSheet,
  sync,
  barcode,
  auth,
  onboarding,
  settings,
  search,
  account,
} as const;

export type Messages = typeof de;
