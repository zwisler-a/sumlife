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
import { weight } from './weight';
import { insights } from './insights';
import { foods } from './foods';
import { templates } from './templates';
import { account } from './account';
import { today } from './today';
import { logging } from './logging';
import { aiLogging } from './aiLogging';
import { micros } from './micros';
import { flags } from './flags';
import { quality } from './quality';
import { healthConnect } from './healthConnect';
import { push } from './push';
import { activity } from './activity';
import { trainingDays } from './trainingDays';
import { voice } from './voice';
import { imports } from './imports';
import { share } from './share';
import { pwa } from './pwa';
import { titles } from './titles';
import { chat } from './chat';
import { sso } from './sso';
import { pushy } from './pushy';
import { mcp } from './mcp';
import { mealie } from './mealie';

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
  weight,
  insights,
  foods,
  templates,
  account,
  today,
  logging,
  aiLogging,
  micros,
  flags,
  quality,
  healthConnect,
  push,
  activity,
  trainingDays,
  voice,
  imports,
  share,
  pwa,
  titles,
  chat,
  sso,
  pushy,
  mcp,
  mealie,
} as const;

export type Messages = typeof de;
