import { useEffect, useState } from 'react';
import {
  buildQuickAddEntry,
  foodFromEntry,
  nutrientsForQuantity,
  prefillQuantity,
  timeOfDay,
  type FoodRecord,
  type LogEntryRecord,
} from '@sumlife/shared';
import { Button, Sheet, useToast } from '../../components/ui';
import { useDataSession } from '../../data';
import { t } from '../../i18n';
import { QuantityForm } from './QuantityForm';
import { QuickAddForm } from './QuickAddForm';
import { loggedAt, useLogActions } from './data';

export type EditEntrySheetProps = {
  entry: LogEntryRecord | null;
  onClose: () => void;
};

/** Edit an entry's quantity, meal and time, or delete it with 5 s undo (LOG-8). */
export function EditEntrySheet({ entry, onClose }: EditEntrySheetProps) {
  return (
    <Sheet open={entry !== null} onClose={onClose} title={t('logging.edit.title')}>
      {entry && <EditEntryContent key={entry.id} entry={entry} onClose={onClose} />}
    </Sheet>
  );
}

function EditEntryContent({ entry, onClose }: { entry: LogEntryRecord; onClose: () => void }) {
  const session = useDataSession();
  const toast = useToast();
  const { updateEntry, deleteEntry } = useLogActions();
  // the original food (cached locally when it was logged); undefined while loading
  const [food, setFood] = useState<FoodRecord | null | undefined>(entry.food ? undefined : null);

  useEffect(() => {
    if (!entry.food || !session) return;
    let active = true;
    void session
      .repo('foods')
      .get(entry.food)
      .then((f) => {
        if (active) setFood(f ?? null);
      });
    return () => {
      active = false;
    };
  }, [entry.food, session]);

  const remove = async () => {
    await deleteEntry(entry);
    onClose();
  };
  const saved = () => {
    toast.show({ message: t('logging.edit.saved'), variant: 'success', duration: 2500 });
    onClose();
  };
  const deleteButton = (
    <Button variant="danger" onClick={() => void remove()}>
      {t('logging.edit.delete')}
    </Button>
  );
  const time = timeOfDay(entry.logged_at);

  if (food === undefined) return null;

  const editable =
    food ?? foodFromEntry(entry, `1 ${t('common.units.piece')}`, `1 ${t('common.units.serving')}`);

  if (entry.input_method === 'quick_add' || !editable) {
    return (
      <QuickAddForm
        meal={entry.meal}
        time={time}
        initial={{ name: entry.name, ...entry.nutrients }}
        submitLabel={t('logging.quantity.save')}
        secondary={deleteButton}
        onSubmit={async ({ input, name, meal, time: newTime }) => {
          const draft = buildQuickAddEntry(input, {
            date: entry.date,
            meal,
            logged_at: loggedAt(entry.date, newTime),
            name,
          });
          await updateEntry(entry.id, {
            name: draft.name,
            meal: draft.meal,
            logged_at: draft.logged_at,
            nutrients: draft.nutrients,
          });
          saved();
        }}
      />
    );
  }

  return (
    <QuantityForm
      food={food ? editable : { ...editable, name_de: entry.name }}
      initial={prefillQuantity(editable, entry)}
      meal={entry.meal}
      time={time}
      submitLabel={t('logging.quantity.save')}
      secondary={deleteButton}
      onSubmit={async ({ choice, meal, time: newTime }) => {
        const { grams, nutrients } = nutrientsForQuantity(editable, choice);
        await updateEntry(entry.id, {
          quantity: choice.quantity,
          unit: choice.unit,
          grams,
          nutrients,
          meal,
          logged_at: loggedAt(entry.date, newTime),
        });
        saved();
      }}
    />
  );
}
