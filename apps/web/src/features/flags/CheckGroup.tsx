/** A grid of checkboxes for flag keys (diet preferences, allergens, food flags). */
export function CheckGroup({
  label,
  options,
  selected,
  onChange,
}: {
  label: string;
  options: { value: string; label: string }[];
  selected: readonly string[];
  onChange: (value: string, checked: boolean) => void;
}) {
  return (
    <fieldset className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,10rem),1fr))] gap-2">
      <legend className="sr-only">{label}</legend>
      {options.map((o) => (
        <label
          key={o.value}
          className="flex min-h-tap cursor-pointer items-center gap-3 rounded-xl border border-border px-3"
        >
          <input
            type="checkbox"
            className="size-5 accent-primary"
            checked={selected.includes(o.value)}
            onChange={(e) => onChange(o.value, e.target.checked)}
          />
          <span className="min-w-0 [overflow-wrap:anywhere]">{o.label}</span>
        </label>
      ))}
    </fieldset>
  );
}
