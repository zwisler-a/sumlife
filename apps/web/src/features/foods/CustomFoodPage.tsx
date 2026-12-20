import { useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router';
import { customFoodDraftFromFood } from '@sumlife/shared';
import { Button, Dialog, EmptyState, Spinner, useToast } from '../../components/ui';
import { useDataSession, useLiveRecords } from '../../data';
import { t } from '../../i18n';
import { OWN_FOODS_PATH, saveCustomFood, type CustomFoodLocationState } from './actions';
import { CustomFoodForm } from './CustomFoodForm';

// back to Einstellungen → Eigene Lebensmittel unless the caller says otherwise (ADR-0089)
const DEFAULT_RETURN = OWN_FOODS_PATH;

/** `/lebensmittel/neu` (optionally prefilled via location state) and `/lebensmittel/:id`. */
export default function CustomFoodPage() {
  const { id } = useParams();
  const location = useLocation();
  const state = (location.state ?? {}) as CustomFoodLocationState;
  const navigate = useNavigate();
  const toast = useToast();
  const session = useDataSession();
  const returnTo = state.returnTo ?? DEFAULT_RETURN;
  const [confirmDelete, setConfirmDelete] = useState(false);

  // null = loaded but missing (or not an own food); undefined = loading
  const food = useLiveRecords(
    'foods',
    async (repo) => {
      if (!id) return null;
      const record = await repo.get(id);
      return record && record.owner === session?.userId ? record : null;
    },
    [id, session?.userId],
  );

  if (!session || (id && food === undefined)) {
    return (
      <div className="flex justify-center py-10">
        <Spinner />
      </div>
    );
  }
  if (id && !food) {
    return <EmptyState title={t('foods.notFound')} />;
  }

  const title = id ? t('foods.editTitle') : t('foods.newTitle');
  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-2xl font-bold">{title}</h1>
      <CustomFoodForm
        key={food?.id ?? 'new'}
        initial={food ? customFoodDraftFromFood(food) : state.prefill}
        fromLabel={!food && state.fromLabel}
        onCancel={() => void navigate(returnTo)}
        onSubmit={async (draft) => {
          const saved = await saveCustomFood(session.repo, draft, food?.id);
          toast.show({ message: t('foods.saved'), variant: 'success' });
          void navigate(returnTo, { state: { createdFoodId: saved.id } });
        }}
        extraActions={
          food ? (
            <Button variant="danger" onClick={() => setConfirmDelete(true)}>
              {t('foods.delete')}
            </Button>
          ) : null
        }
      />
      {food && (
        <Dialog
          open={confirmDelete}
          onClose={() => setConfirmDelete(false)}
          title={t('foods.deleteConfirmTitle')}
          footer={
            <>
              <Button variant="secondary" onClick={() => setConfirmDelete(false)}>
                {t('common.cancel')}
              </Button>
              <Button
                variant="danger"
                onClick={async () => {
                  await session.repo('foods').softDelete(food.id);
                  toast.show({ message: t('foods.deleted') });
                  void navigate(returnTo, { replace: true });
                }}
              >
                {t('common.delete')}
              </Button>
            </>
          }
        >
          <p>{t('foods.deleteConfirmText', { name: food.name_de })}</p>
        </Dialog>
      )}
    </div>
  );
}
