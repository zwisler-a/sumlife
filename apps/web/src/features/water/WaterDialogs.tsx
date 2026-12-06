import { useId, useState, type FormEvent } from 'react';
import {
  WATER_AMOUNT_MAX_ML,
  WATER_AMOUNT_MIN_ML,
  WATER_GOAL_MAX_ML,
  WATER_GOAL_MIN_ML,
  isValidWaterAmount,
  isValidWaterGoal,
} from '@sumlife/shared';
import { Button, Dialog, NumberField } from '../../components/ui';
import { t } from '../../i18n';

type NumberDialogProps = {
  open: boolean;
  title: string;
  label: string;
  initial: number | null;
  hint?: string;
  invalidText: string;
  isValid: (value: number) => boolean;
  onClose: () => void;
  onSubmit: (value: number) => Promise<void>;
};

function NumberDialog(props: NumberDialogProps) {
  // remount the form on every open so it starts from `initial`
  return props.open ? <NumberDialogForm {...props} /> : null;
}

function NumberDialogForm({
  title,
  label,
  initial,
  hint,
  invalidText,
  isValid,
  onClose,
  onSubmit,
}: NumberDialogProps) {
  const [value, setValue] = useState<number | null>(initial);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const formId = useId();

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (value === null || !isValid(value)) {
      setError(invalidText);
      return;
    }
    setBusy(true);
    try {
      await onSubmit(value);
      onClose();
    } catch {
      setError(t('water.error'));
      setBusy(false);
    }
  };

  return (
    <Dialog
      open
      onClose={onClose}
      title={title}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('water.cancel')}
          </Button>
          <Button type="submit" form={formId} loading={busy}>
            {t('water.save')}
          </Button>
        </>
      }
    >
      <form id={formId} onSubmit={submit} noValidate>
        <NumberField
          label={label}
          unit="ml"
          value={value}
          onChange={(v) => {
            setValue(v);
            setError(undefined);
          }}
          decimals={0}
          min={0}
          max={100000}
          hint={hint}
          error={error}
        />
      </form>
    </Dialog>
  );
}

/** "Eigene Menge": logs a custom amount of water. */
export function CustomWaterDialog({
  open,
  onClose,
  onAdd,
}: {
  open: boolean;
  onClose: () => void;
  onAdd: (ml: number) => Promise<void>;
}) {
  return (
    <NumberDialog
      open={open}
      title={t('water.customTitle')}
      label={t('water.amount')}
      initial={null}
      invalidText={t('water.amountInvalid', { min: WATER_AMOUNT_MIN_ML, max: WATER_AMOUNT_MAX_ML })}
      isValid={isValidWaterAmount}
      onClose={onClose}
      onSubmit={onAdd}
    />
  );
}

/** Edits the daily water goal. */
export function WaterGoalDialog({
  open,
  goal,
  onClose,
  onSave,
}: {
  open: boolean;
  goal: number;
  onClose: () => void;
  onSave: (ml: number) => Promise<void>;
}) {
  return (
    <NumberDialog
      open={open}
      title={t('water.goalTitle')}
      label={t('water.goal')}
      initial={goal}
      hint={t('water.goalHint')}
      invalidText={t('water.goalInvalid', { min: WATER_GOAL_MIN_ML, max: WATER_GOAL_MAX_ML })}
      isValid={isValidWaterGoal}
      onClose={onClose}
      onSubmit={onSave}
    />
  );
}
