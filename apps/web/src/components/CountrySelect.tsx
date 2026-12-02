import { ISO_COUNTRIES, isValidIsoCountryCode } from "@kulgo/shared";

export interface CountrySelectProps {
  id?: string;
  value: string;
  onChange: (countryCode: string) => void;
  allowEmpty?: boolean;
  emptyLabel?: string;
  required?: boolean;
  disabled?: boolean;
  ariaLabel?: string;
  className?: string;
  dataTestId?: string;
}

/**
 * Standard ISO 3166-1 alpha-2 country dropdown (Issue #86).
 * Prevents silent 2-character truncation or invalid country codes while
 * supporting native keyboard type-ahead search (e.g. typing "Est" jumps to
 * "Estonia (EE)").
 */
export function CountrySelect({
  id,
  value,
  onChange,
  allowEmpty = false,
  emptyLabel = "Select country...",
  required = false,
  disabled = false,
  ariaLabel,
  className = "",
  dataTestId,
}: CountrySelectProps) {
  const normalizedValue = value.trim().toUpperCase();
  const hasUnknownLegacyValue =
    normalizedValue.length > 0 && !isValidIsoCountryCode(normalizedValue);

  return (
    <select
      id={id}
      value={normalizedValue}
      onChange={(e) => onChange(e.target.value)}
      required={required}
      disabled={disabled}
      aria-label={ariaLabel}
      data-testid={dataTestId}
      className={className}
    >
      {(allowEmpty || !normalizedValue) && (
        <option value="">{emptyLabel}</option>
      )}
      {hasUnknownLegacyValue && (
        <option value={normalizedValue}>{normalizedValue} (Legacy)</option>
      )}
      {ISO_COUNTRIES.map((country) => (
        <option key={country.code} value={country.code}>
          {country.name} ({country.code})
        </option>
      ))}
    </select>
  );
}
