// Fallback flow behind "Etikett fotografieren" until T11 registers the label-photo flow: the
// T08 custom food form, inline in the add sheet and prefilled with the scanned barcode. After
// saving, the add sheet continues with the quantity screen for the new food.
import { useToast } from '../../components/ui';
import { useDataSession } from '../../data';
import { t } from '../../i18n';
import { CustomFoodForm, customFoodFormLocation, saveCustomFood } from '../foods';
import { registerUnknownBarcodeFlow, type UnknownBarcodeFlowProps } from './extensions';

function CustomFoodFlow({ barcode, onCreated, onCancel }: UnknownBarcodeFlowProps) {
  const session = useDataSession();
  const toast = useToast();
  const { prefill } = customFoodFormLocation({ barcode }).state;
  if (!session) return null;
  return (
    <CustomFoodForm
      initial={prefill}
      onCancel={onCancel}
      onSubmit={async (draft) => {
        const food = await saveCustomFood(session.repo, draft);
        toast.show({ message: t('foods.saved'), variant: 'success' });
        onCreated(food);
      }}
    />
  );
}

registerUnknownBarcodeFlow({
  kind: 'custom-food',
  render: (props) => <CustomFoodFlow {...props} />,
});
