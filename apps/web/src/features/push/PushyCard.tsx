import { useEffect, useId, useState } from 'react';
import { isValidPushyTopic, type PushySettings } from '@sumlife/shared';
import { fetchPushySettings, savePushySettings, sendTestPush } from '../../api/sumlife';
import { Button, Card, Input, useToast } from '../../components/ui';
import { t } from '../../i18n';
import { currentTimeZone } from './pushClient';

type Busy = 'toggle' | 'topic' | 'test' | null;

/**
 * Einstellungen → Erinnerungen → Pushy: per-user opt-in to receive reminders, the weekly summary
 * and test messages through the owner's Pushy server, on an editable topic. Shown only when the
 * server has PUSHY_URL set; independent of Web Push (works without VAPID keys).
 */
export function PushyCard() {
  const [settings, setSettings] = useState<PushySettings | null>(null);
  const [topic, setTopic] = useState('');
  const [busy, setBusy] = useState<Busy>(null);
  const toast = useToast();
  const switchId = useId();

  useEffect(() => {
    let cancelled = false;
    void fetchPushySettings()
      .then(async (loaded) => {
        let current = loaded;
        // reminder times are local: follow the device's time zone when it changed
        const tz = currentTimeZone();
        if (loaded.available && loaded.enabled && loaded.tz !== tz) {
          current = await savePushySettings({ enabled: true, topic: loaded.topic, tz }).catch(
            () => loaded,
          );
        }
        if (cancelled) return;
        setSettings(current);
        setTopic(current.topic);
      })
      .catch(() => {
        // offline or an older server: no Pushy card
      });
    return () => {
      cancelled = true;
    };
  }, []);

  if (!settings?.available) return null;

  const trimmed = topic.trim();
  const valid = trimmed === '' || isValidPushyTopic(trimmed);
  const dirty = trimmed !== settings.topic;

  const save = async (enabled: boolean, nextTopic: string, kind: 'toggle' | 'topic') => {
    setBusy(kind);
    try {
      const saved = await savePushySettings({ enabled, topic: nextTopic, tz: currentTimeZone() });
      setSettings(saved);
      setTopic(saved.topic);
      const message =
        kind === 'topic' ? 'pushy.saved' : saved.enabled ? 'pushy.enabled' : 'pushy.disabled';
      toast.show({ message: t(message), variant: 'success' });
    } catch {
      toast.show({ message: t('pushy.error'), variant: 'error' });
    } finally {
      setBusy(null);
    }
  };

  const test = async () => {
    setBusy('test');
    try {
      const result = await sendTestPush();
      const ok = result.pushy === 'sent';
      toast.show({
        message: t(ok ? 'pushy.testSent' : 'pushy.testFailed'),
        variant: ok ? 'success' : 'error',
      });
    } catch {
      toast.show({ message: t('pushy.testFailed'), variant: 'error' });
    } finally {
      setBusy(null);
    }
  };

  return (
    <Card title={t('pushy.title')}>
      <div className="flex flex-col gap-3" data-testid="pushy-card">
        <p className="text-sm text-muted">{t('pushy.hint')}</p>
        <div className="flex min-h-tap items-center gap-3">
          <input
            id={switchId}
            type="checkbox"
            role="switch"
            className="size-5 accent-primary"
            checked={settings.enabled}
            disabled={busy !== null || !valid}
            onChange={(e) => void save(e.target.checked, trimmed, 'toggle')}
          />
          <label htmlFor={switchId}>{t('pushy.toggle')}</label>
        </div>
        <Input
          label={t('pushy.topic')}
          hint={t('pushy.topicHint', { example: settings.default_topic })}
          error={valid ? undefined : t('pushy.topicInvalid')}
          value={topic}
          maxLength={255}
          autoComplete="off"
          spellCheck={false}
          onChange={(e) => setTopic(e.target.value)}
        />
        <div className="flex flex-wrap gap-2">
          <Button
            variant="secondary"
            loading={busy === 'topic'}
            disabled={busy !== null || !valid || !dirty}
            onClick={() => void save(settings.enabled, trimmed, 'topic')}
          >
            {t('pushy.saveTopic')}
          </Button>
          {topic !== settings.default_topic && (
            <Button
              variant="ghost"
              disabled={busy !== null}
              onClick={() => setTopic(settings.default_topic)}
            >
              {t('pushy.resetTopic')}
            </Button>
          )}
          {settings.enabled && (
            <Button
              variant="secondary"
              loading={busy === 'test'}
              disabled={busy !== null}
              onClick={() => void test()}
            >
              {t('pushy.test')}
            </Button>
          )}
        </div>
      </div>
    </Card>
  );
}
