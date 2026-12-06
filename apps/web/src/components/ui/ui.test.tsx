import { describe, expect, it, vi } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { Button, Dialog, NumberField, Select, Sheet, ToastProvider, useToast } from './index';

describe('Button', () => {
  it('renders a labelled button and disables while loading', async () => {
    const onClick = vi.fn();
    const { rerender } = render(<Button onClick={onClick}>Speichern</Button>);
    await userEvent.click(screen.getByRole('button', { name: 'Speichern' }));
    expect(onClick).toHaveBeenCalledOnce();
    rerender(
      <Button onClick={onClick} loading>
        Speichern
      </Button>,
    );
    expect(screen.getByRole('button', { name: /Speichern/ })).toBeDisabled();
  });
});

describe('NumberField', () => {
  function Harness({ onValue }: { onValue: (v: number | null) => void }) {
    const [value, setValue] = useState<number | null>(100);
    return (
      <NumberField
        label="Menge"
        unit="g"
        min={0}
        value={value}
        onChange={(v) => {
          setValue(v);
          onValue(v);
        }}
      />
    );
  }

  it('parses German decimals and reports null for empty input', async () => {
    const onValue = vi.fn();
    render(<Harness onValue={onValue} />);
    const input = screen.getByLabelText('Menge');
    expect(input).toHaveValue('100');
    await userEvent.clear(input);
    expect(onValue).toHaveBeenLastCalledWith(null);
    await userEvent.type(input, '1,5');
    expect(onValue).toHaveBeenLastCalledWith(1.5);
  });

  it('shows a German error for invalid values', async () => {
    const onValue = vi.fn();
    render(<Harness onValue={onValue} />);
    const input = screen.getByLabelText('Menge');
    await userEvent.clear(input);
    await userEvent.type(input, 'abc');
    expect(screen.getByRole('alert')).toHaveTextContent('Bitte gib eine gültige Zahl ein.');
    expect(input).toHaveAttribute('aria-invalid', 'true');
  });
});

describe('Select', () => {
  it('emits the selected value', async () => {
    const onChange = vi.fn();
    render(
      <Select
        label="Mahlzeit"
        value="breakfast"
        onChange={onChange}
        options={[
          { value: 'breakfast', label: 'Frühstück' },
          { value: 'lunch', label: 'Mittagessen' },
        ]}
      />,
    );
    await userEvent.selectOptions(screen.getByLabelText('Mahlzeit'), 'lunch');
    expect(onChange).toHaveBeenCalledWith('lunch');
  });
});

describe('Sheet / Dialog', () => {
  it('opens as a labelled modal and closes on Escape and close button', async () => {
    const onClose = vi.fn();
    const { rerender } = render(
      <Sheet open onClose={onClose} title="Hinzufügen">
        <p>Inhalt</p>
      </Sheet>,
    );
    expect(screen.getByRole('dialog', { name: 'Hinzufügen' })).toBeInTheDocument();
    await userEvent.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalledTimes(1);
    await userEvent.click(screen.getByRole('button', { name: 'Schließen' }));
    expect(onClose).toHaveBeenCalledTimes(2);
    rerender(
      <Dialog open={false} onClose={onClose} title="Löschen?">
        x
      </Dialog>,
    );
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});

describe('Toast', () => {
  function Trigger({ onUndo }: { onUndo: () => void }) {
    const toast = useToast();
    return (
      <button
        type="button"
        onClick={() =>
          toast.show({
            message: 'Eintrag gelöscht',
            action: { label: 'Rückgängig', onAction: onUndo },
          })
        }
      >
        Löschen
      </button>
    );
  }

  it('shows an undo action and auto-dismisses after 5 s', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const onUndo = vi.fn();
    render(
      <ToastProvider>
        <Trigger onUndo={onUndo} />
      </ToastProvider>,
    );
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    await user.click(screen.getByRole('button', { name: 'Löschen' }));
    expect(screen.getByText('Eintrag gelöscht')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Rückgängig' }));
    expect(onUndo).toHaveBeenCalledOnce();
    expect(screen.queryByText('Eintrag gelöscht')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Löschen' }));
    act(() => {
      vi.advanceTimersByTime(5100);
    });
    expect(screen.queryByText('Eintrag gelöscht')).not.toBeInTheDocument();
    vi.useRealTimers();
  });

  function LogHarness() {
    const toast = useToast();
    const [open, setOpen] = useState(false);
    return (
      <>
        <button type="button" onClick={() => setOpen(true)}>
          Hinzufügen
        </button>
        <button
          type="button"
          onClick={() => toast.show({ message: '„Apfel“ eingetragen', variant: 'success' })}
        >
          Apfel loggen
        </button>
        <button
          type="button"
          onClick={() => toast.show({ message: '„Banane“ eingetragen', variant: 'success' })}
        >
          Banane loggen
        </button>
        <button
          type="button"
          onClick={() =>
            toast.show({
              message: 'Eintrag gelöscht',
              action: { label: 'Rückgängig', onAction: () => {} },
            })
          }
        >
          Löschen
        </button>
        <Sheet open={open} onClose={() => setOpen(false)} title="Hinzufügen">
          <p>Zuletzt</p>
        </Sheet>
      </>
    );
  }

  function toastStack() {
    return screen.getByText('„Apfel“ eingetragen').closest('[aria-live]') as HTMLElement;
  }

  it('moves the toast stack to the top while a sheet is open and back when it closes', async () => {
    const user = userEvent.setup();
    render(
      <ToastProvider>
        <LogHarness />
      </ToastProvider>,
    );
    await user.click(screen.getByRole('button', { name: 'Apfel loggen' }));
    expect(toastStack()).toHaveAttribute('data-placement', 'bottom');
    expect(toastStack().className).toContain('bottom-24');

    await user.click(screen.getByRole('button', { name: 'Hinzufügen' }));
    expect(screen.getByRole('dialog', { name: 'Hinzufügen' })).toBeInTheDocument();
    expect(toastStack()).toHaveAttribute('data-placement', 'top');
    expect(toastStack().className).not.toContain('bottom-24');
    expect(toastStack().className).toContain('top-');

    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(toastStack()).toHaveAttribute('data-placement', 'bottom');
  });

  it('shows one confirmation after quick repeat logs but keeps undo toasts', async () => {
    const user = userEvent.setup();
    render(
      <ToastProvider>
        <LogHarness />
      </ToastProvider>,
    );
    await user.click(screen.getByRole('button', { name: 'Löschen' }));
    await user.click(screen.getByRole('button', { name: 'Banane loggen' }));
    await user.click(screen.getByRole('button', { name: 'Apfel loggen' }));
    expect(screen.queryByText('„Banane“ eingetragen')).not.toBeInTheDocument();
    expect(screen.getByText('„Apfel“ eingetragen')).toBeInTheDocument();
    expect(screen.getByText('Eintrag gelöscht')).toBeInTheDocument();
    expect(screen.getAllByRole('status')).toHaveLength(2);
  });

  it('does not restart the countdown when the stack moves', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    render(
      <ToastProvider>
        <LogHarness />
      </ToastProvider>,
    );
    await user.click(screen.getByRole('button', { name: 'Apfel loggen' }));
    act(() => {
      vi.advanceTimersByTime(3000);
    });
    await user.click(screen.getByRole('button', { name: 'Hinzufügen' }));
    act(() => {
      vi.advanceTimersByTime(2100);
    });
    expect(screen.queryByText('„Apfel“ eingetragen')).not.toBeInTheDocument();
    vi.useRealTimers();
  });
});
