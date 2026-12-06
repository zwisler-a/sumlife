import { useId, useRef, useState } from 'react';
import { Link } from 'react-router';
import type { Meal, ReminderRecord } from '@sumlife/shared';
import { Button, Card, Input, Spinner, useToast } from '../../components/ui';
import { t, type MessageKey } from '../../i18n';
import { useLiveRecords, useRepo } from '../../data';
import { detectPlatform } from './pushClient';
import { isValidLocalTime, reminderRows, saveReminder, type ReminderRow } from './reminders';
import { usePushDevice, type PushDeviceStatus, type PushOutcome } from './usePushDevice';

const STATUS_TEXT: Record<Exclude<PushDeviceStatus, 'loading'>, MessageKey> = {
  on: 'push.device.on',
  off: 'push.device.off',
  unsupported: 'push.device.unsupported',
  'ios-install': 'push.ios.text',
  'not-configured': 'push.device.notConfigured',
  denied: 'push.device.denied',
};

const OUTCOME_TEXT: Record<PushOutcome, { key: MessageKey; ok: boolean }> = {
  enabled: { key: 'push.device.enabled', ok: true },
  disabled: { key: 'push.device.disabled', ok: true },
  test_sent: { key: 'push.device.testSent', ok: true },
  test_failed: { key: 'push.device.testFailed', ok: false },
  denied: { key: 'push.device.denied', ok: false },
  unsupported: { key: 'push.device.unsupported', ok: false },
  not_configured: { key: 'push.device.notConfigured', ok: false },
  error: { key: 'push.device.error', ok: false },
};

function DeviceCard() {
  const { status, busy, run } = usePushDevice();
  const toast = useToast();

  const act = async (action: 'enable' | 'disable' | 'test') => {
    const outcome = await run(action);
    const text = OUTCOME_TEXT[outcome];
    toast.show({ message: t(text.key), variant: text.ok ? 'success' : 'error' });
  };

  return (
    <Card title={t('push.device.title')}>
      <div className="flex flex-col gap-3">
        {status === 'loading' ? (
          <p className="flex items-center gap-2 text-sm text-muted">
            <Spinner size="sm" /> {t('push.device.loading')}
          </p>
        ) : (
          <p
            className={status === 'denied' ? 'text-sm text-danger' : 'text-sm text-muted'}
            data-testid="push-status"
            data-status={status}
          >
            {t(STATUS_TEXT[status])}
          </p>
        )}
        {(status === 'off' || status === 'denied') && (
          <Button
            loading={busy === 'enable'}
            disabled={busy !== null}
            onClick={() => void act('enable')}
          >
            {t('push.device.enable')}
          </Button>
        )}
        {status === 'on' && (
          <>
            <Button
              variant="secondary"
              loading={busy === 'test'}
              disabled={busy !== null}
              onClick={() => void act('test')}
            >
              {t('push.device.test')}
            </Button>
            <Button
              variant="secondary"
              loading={busy === 'disable'}
              disabled={busy !== null}
              onClick={() => void act('disable')}
            >
              {t('push.device.disable')}
            </Button>
          </>
        )}
        <p className="text-sm text-muted">{t('push.device.otherDevices')}</p>
      </div>
    </Card>
  );
}

/** iOS hint (ACC-8): Web Push on iPhone/iPad only works for apps added to the home screen. */
export function IosNote({ highlight }: { highlight: boolean }) {
  return (
    <section
      role="note"
      aria-labelledby="push-ios-title"
      data-testid="push-ios-note"
      data-highlight={highlight ? 'true' : 'false'}
      className={
        highlight
          ? 'rounded-card border border-warning bg-surface p-4'
          : 'rounded-card border border-border bg-surface p-4'
      }
    >
      <h2 id="push-ios-title" className="font-semibold">
        {t('push.ios.title')}
      </h2>
      <p className="mt-1 text-sm text-muted">{t('push.ios.text')}</p>
    </section>
  );
}

function ReminderRowEditor({
  row,
  onToggle,
  onTime,
}: {
  row: ReminderRow;
  onToggle: (row: ReminderRow, enabled: boolean) => void;
  onTime: (row: ReminderRow, time: string) => void;
}) {
  const id = useId();
  const meal = t(`push.meals.${row.meal}`);
  // Local copy for instant feedback (Dexie writes are async); follows the stored record
  // whenever it changes (own write landed, or a sync from another device).
  const source = `${row.enabled}|${row.local_time}`;
  const [local, setLocal] = useState({ enabled: row.enabled, time: row.local_time, source });
  if (local.source !== source) {
    setLocal({ enabled: row.enabled, time: row.local_time, source });
  }
  return (
    <li
      className="flex flex-wrap items-end justify-between gap-3 border-b border-border pb-3 last:border-0 last:pb-0"
      data-testid={`reminder-${row.meal}`}
    >
      <div className="flex min-h-tap items-center gap-3">
        <input
          id={id}
          type="checkbox"
          role="switch"
          className="size-5 accent-primary"
          checked={local.enabled}
          aria-label={t('push.reminders.enabledLabel', { meal })}
          onChange={(e) => {
            const enabled = e.target.checked;
            setLocal((l) => ({ ...l, enabled }));
            onToggle({ ...row, local_time: local.time }, enabled);
          }}
        />
        <label htmlFor={id} className="font-medium">
          {meal}
        </label>
      </div>
      <div className="w-32">
        <Input
          type="time"
          label={t('push.reminders.time', { meal })}
          className="text-right"
          value={local.time}
          disabled={!local.enabled}
          onChange={(e) => {
            const time = e.target.value;
            setLocal((l) => ({ ...l, time }));
            onTime(row, time);
          }}
        />
      </div>
    </li>
  );
}

function RemindersCard() {
  const repo = useRepo('reminders');
  const records = useLiveRecords('reminders', (r) => r.query());
  const rows = reminderRows((records ?? []) as ReminderRecord[]);

  // Writes run one after another and look the record up again, so quick successive edits
  // (switch on, then change the time) never create two reminders for one meal.
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const save = (meal: Meal, patch: Partial<Pick<ReminderRecord, 'enabled' | 'local_time'>>) => {
    if (!repo) return;
    queue.current = queue.current.then(() => saveReminder(repo, meal, patch)).catch(() => {});
  };

  const onToggle = (row: ReminderRow, enabled: boolean) => {
    save(row.meal, { enabled, local_time: row.local_time });
  };
  const onTime = (row: ReminderRow, time: string) => {
    if (!isValidLocalTime(time)) return;
    save(row.meal, { local_time: time, enabled: true });
  };

  return (
    <Card title={t('push.reminders.title')}>
      <div className="flex flex-col gap-3">
        <p className="text-sm text-muted">{t('push.reminders.hint')}</p>
        {records === undefined ? (
          <Spinner />
        ) : (
          <ul className="flex flex-col gap-3">
            {rows.map((row) => (
              <ReminderRowEditor key={row.meal} row={row} onToggle={onToggle} onTime={onTime} />
            ))}
          </ul>
        )}
      </div>
    </Card>
  );
}

/** Einstellungen → Erinnerungen (T13, ACC-8). */
export default function RemindersPage() {
  const platform = detectPlatform();
  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center gap-2">
        <Link to="/einstellungen" className="text-sm text-primary underline">
          {t('settings.title')}
        </Link>
      </div>
      <h1 className="text-2xl font-bold">{t('push.title')}</h1>
      <DeviceCard />
      <IosNote highlight={platform.ios && !platform.standalone} />
      <RemindersCard />
      <Card title={t('push.weekly.title')}>
        <p className="text-sm text-muted">{t('push.weekly.text')}</p>
      </Card>
    </div>
  );
}
