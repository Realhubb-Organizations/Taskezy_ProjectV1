// Phone version of the website's SearchableMultiSelect — kept as a thin
// wrapper so existing screens keep their props. The real component (search
// box, tick boxes, Select All, Clear, × on the trigger) is in SearchSelect.tsx.
import React from "react";
import { OptionsInput, SearchMultiSelect, SelectVariant } from "./SearchSelect";

export default function MultiSelect({
  label,
  allLabel = "All",
  options,
  selected,
  onChange,
  variant = "pill",
  disabled,
  icon,
  logos
}: {
  label: string;
  allLabel?: string;
  options: OptionsInput;
  selected: string[];
  onChange: (next: string[]) => void;
  variant?: SelectVariant;
  disabled?: boolean;
  /** toolbar-icon variant: icon before the label (website Reports filters). */
  icon?: React.ReactNode;
  /** Options shown with their Meta / Google / Data logo (website renderLabel={PlatformLabel}). */
  logos?: boolean;
}) {
  return (
    <SearchMultiSelect
      label={label}
      placeholder={allLabel}
      options={options}
      selected={selected}
      onChange={onChange}
      variant={variant}
      disabled={disabled}
      icon={icon}
      logos={logos}
    />
  );
}
