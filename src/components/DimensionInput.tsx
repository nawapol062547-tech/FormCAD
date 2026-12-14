import React, { useEffect, useState } from 'react';

interface DimensionInputProps {
  id: string;
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  unit?: string;
  onChange: (next: number) => void;
}

export const DimensionInput: React.FC<DimensionInputProps> = ({
  id,
  label,
  value,
  min,
  max,
  step = 1,
  unit = 'mm',
  onChange,
}) => {
  const safeValue = Number.isFinite(value) ? value : min;
  const [draft, setDraft] = useState<string>(String(safeValue));
  const [isFocused, setIsFocused] = useState(false);

  useEffect(() => {
    if (!isFocused) {
      setDraft(String(safeValue));
    }
  }, [safeValue, isFocused]);

  const commitDraft = (rawText: string) => {
    const trimmed = rawText.trim();
    if (trimmed === '' || trimmed === '-' || trimmed === '.' || trimmed === '-.') {
      setDraft(String(safeValue));
      return;
    }
    const parsed = Number(trimmed);
    if (!Number.isFinite(parsed)) {
      setDraft(String(safeValue));
      return;
    }
    const clamped = Math.min(max, Math.max(min, parsed));
    setDraft(String(clamped));
    if (clamped !== safeValue) {
      onChange(clamped);
    }
  };

  const handleNumberChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const raw = e.target.value;
    setDraft(raw);
    const trimmed = raw.trim();
    if (trimmed === '' || trimmed === '-' || trimmed === '.' || trimmed === '-.') return;
    const parsed = Number(trimmed);
    if (!Number.isFinite(parsed)) return;
    if (parsed >= min && parsed <= max) {
      onChange(parsed);
    }
  };

  const handleFocus = () => {
    setIsFocused(true);
    setDraft(String(safeValue));
  };

  const handleBlur = () => {
    setIsFocused(false);
    commitDraft(draft);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      commitDraft(draft);
      e.currentTarget.blur();
    } else if (e.key === 'Escape') {
      setDraft(String(safeValue));
      e.currentTarget.blur();
    }
  };

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <label
          htmlFor={id}
          className="text-[13.5px] font-normal text-[#4B5262] dark:text-[#A0A8B8] leading-snug"
        >
          {label}
        </label>
        <div className="flex items-center gap-1.5 shrink-0">
          <input
            id={id}
            type="number"
            value={isFocused ? draft : String(safeValue)}
            min={min}
            max={max}
            step={step}
            onFocus={handleFocus}
            onChange={handleNumberChange}
            onBlur={handleBlur}
            onKeyDown={handleKeyDown}
            className="w-[74px] rounded-md bg-[#F4F5F7] dark:bg-[#191D26] border border-transparent hover:border-black/10 dark:hover:border-white/15 focus:bg-white dark:focus:bg-[#11141B] focus:border-[#2563EB] dark:focus:border-[#60A5FA] px-2 py-1 text-right text-[13.5px] font-mono-num font-medium text-[#14171F] dark:text-[#F3F4F6] focus:outline-none focus:ring-2 focus:ring-[#2563EB]/15 transition-colors"
          />
          {unit && (
            <span className="text-xs font-mono-num text-[#8A92A3] dark:text-[#6E7789] w-7 text-left">
              {unit}
            </span>
          )}
        </div>
      </div>
      <input
        type="range"
        aria-label={`${label} slider`}
        min={min}
        max={max}
        step={step}
        value={Math.min(max, Math.max(min, safeValue))}
        onChange={(e) => {
          const next = Number(e.target.value);
          setDraft(String(next));
          onChange(next);
        }}
        className="cad-slider w-full cursor-pointer"
      />
    </div>
  );
};
