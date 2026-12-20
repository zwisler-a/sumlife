import { useId, useRef, useState } from 'react';
import { Link } from 'react-router';
import type { ReminderRecord } from '@sumlife/shared';
import { Button, Card, Input, Spinner, useToast } from '../../components/ui';
import { t, type MessageKey } from '../../i18n';
import { useLiveRecords, useRepo } from '../../data';
import { detectPlatform } from './pushClient';
import {
  REMINDER_LABEL_MAX,
  addReminder,
  isValidLocalTime,
  normalizeLabel,
  removeReminder,
  sortedReminders,
  updateReminder,
} from './reminders';
import { usePushDevice, type PushDeviceStatus, type PushOutcome } from './usePushDevice';
import { PushyCard } from './PushyCard';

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
  const { status, busy, run, pushy } = usePushDevice();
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
            {status === 'not-configured' && pushy
              ? t('pushy.deviceNotConfigured')
              : t(STATUS_TEXT[status])}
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
  reminder,
  index,
  onChange,
  onRemove,
}: {
  reminder: ReminderRecord;
  /** 1-based position, names the row for screen readers when it has no label. */
  index: number;
  onChange: (
    reminder: ReminderRecord,
    patch: Partial<Pick<ReminderRecord, 'enabled' | 'local_time' | 'label'>>,
  ) => void;
  onRemove: (reminder: ReminderRecord) => void;
}) {
  const id = useId();
  const name = reminder.label.trim() || t('push.reminders.unnamed', { index });
  // Local copy for instant feedback (Dexie writes are async); follows the stored record
  // whenever it changes (own write landed, or a sync from another device).
  const source = `${reminder.enabled}|${reminder.local_time}|${reminder.label}`;
  const [local, setLocal] = useState({
    enabled: reminder.enabled,
    time: reminder.local_time,
    label: reminder.label,
    source,
  });
  if (local.source !== source) {
    setLocal({
      enabled: reminder.enabled,
      time: reminder.local_time,
      label: reminder.label,
      source,
    });
  }
  return (
    <li
      className="flex flex-col gap-2 border-b border-border pb-3 last:border-0 last:pb-0"
      data-testid="reminder"
    >
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex min-h-tap items-center gap-3">
          <input
            id={id}
            type="checkbox"
            role="switch"
            className="size-5 accent-primary"
            checked={local.enabled}
            aria-label={t('push.reminders.enabledLabel', { name })}
            onChange={(e) => {
              const enabled = e.target.checked;
              setLocal((l) => ({ ...l, enabled }));
              onChange(reminder, { enabled });
            }}
          />
          <div className="w-32">
            <Input
              type="time"
              label={t('push.reminders.time', { name })}
              className="text-right"
              value={local.time}
              onChange={(e) => {
                const time = e.target.value;
                setLocal((l) => ({ ...l, time }));
                if (isValidLocalTime(time)) onChange(reminder, { local_time: time });
              }}
            />
          </div>
        </div>
        <Button
          variant="ghost"
          size="icon"
          aria-label={t('push.reminders.remove', { name })}
          onClick={() => onRemove(reminder)}
        >
          ✕
        </Button>
      </div>
      <Input
        label={t('push.reminders.label', { name })}
        placeholder={t('push.reminders.labelPlaceholder')}
        maxLength={REMINDER_LABEL_MAX}
        value={local.label}
        autoComplete="off"
        onChange={(e) => {
          const label = e.target.value;
          setLocal((l) => ({ ...l, label }));
        }}
        onBlur={() => {
          if (normalizeLabel(local.label) !== reminder.label) {
            onChange(reminder, { label: local.label });
          }
        }}
      />
    </li>
  );
}

function RemindersCard() {
  const repo = useRepo('reminders');
  const records = useLiveRecords('reminders', (r) => r.query());
  const reminders = sortedReminders((records ?? []) as ReminderRecord[]);

  // Writes run one after another, so quick successive edits keep their order.
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const run = (task: () => Promise<unknown>) => {
    queue.current = queue.current.then(task).catch(() => {});
  };

  return (
    <Card title={t('push.reminders.title')}>
      <div className="flex flex-col gap-3">
        <p className="text-sm text-muted">{t('push.reminders.hint')}</p>
        {records === undefined ? (
          <Spinner />
        ) : reminders.length === 0 ? (
          <p className="text-sm text-muted">{t('push.reminders.empty')}</p>
        ) : (
          <ul className="flex flex-col gap-3" aria-label={t('push.reminders.title')}>
            {reminders.map((reminder, i) => (
              <ReminderRowEditor
                key={reminder.id}
                reminder={reminder}
                index={i + 1}
                onChange={(r, patch) => repo && run(() => updateReminder(repo, r.id, patch))}
                onRemove={(r) => repo && run(() => removeReminder(repo, r.id))}
              />
            ))}
          </ul>
        )}
        <Button
          variant="secondary"
          className="self-start"
          disabled={!repo}
          onClick={() => repo && run(() => addReminder(repo))}
        >
          {t('push.reminders.add')}
        </Button>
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
      <PushyCard />
      <IosNote highlight={platform.ios && !platform.standalone} />
      <RemindersCard />
      <Card title={t('push.weekly.title')}>
        <p className="text-sm text-muted">{t('push.weekly.text')}</p>
      </Card>
    </div>
  );
}
