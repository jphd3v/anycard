export function Segmented<T extends string>({
  name,
  label,
  options,
  testIdPrefix,
  value,
  onChange,
}: {
  name: string;
  label: string;
  testIdPrefix?: string;
  options: readonly { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
}) {
  return (
    <div role="radiogroup" aria-label={label} className="settings-segmented">
      {options.map((option) => (
        <label
          key={option.value}
          lang={name === "language" ? option.value : undefined}
          data-testid={testIdPrefix && `${testIdPrefix}${option.value}`}
        >
          <input
            type="radio"
            name={name}
            value={option.value}
            checked={value === option.value}
            onChange={() => onChange(option.value)}
            className="sr-only"
          />
          <span>{option.label}</span>
        </label>
      ))}
    </div>
  );
}
