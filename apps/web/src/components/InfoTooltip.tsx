import { HelpCircle } from "lucide-react";
import { useId, useRef, useState } from "react";

export interface InfoTooltipProps {
  label: string;
  description: string;
  healthyRange?: string;
  align?: "left" | "right" | "center";
  className?: string;
}

/**
 * Accessible `?` info tooltip supporting hover, keyboard focus, click toggle,
 * and Escape dismissal.
 */
export function InfoTooltip({
  label,
  description,
  healthyRange,
  align = "center",
  className = "",
}: InfoTooltipProps) {
  const [open, setOpen] = useState(false);
  const openedByPointerFocusRef = useRef(false);
  const tooltipId = useId();

  const alignClass =
    align === "left"
      ? "left-0"
      : align === "right"
        ? "right-0"
        : "left-1/2 -translate-x-1/2";

  return (
    <span
      className={`relative inline-flex items-center ${className}`}
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
    >
      <button
        type="button"
        aria-label={`About ${label}`}
        aria-expanded={open}
        aria-describedby={open ? tooltipId : undefined}
        onPointerDown={() => {
          if (!open) {
            openedByPointerFocusRef.current = true;
          }
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => {
          openedByPointerFocusRef.current = false;
          setOpen(false);
        }}
        onClick={(e) => {
          e.stopPropagation();
          if (openedByPointerFocusRef.current) {
            openedByPointerFocusRef.current = false;
            setOpen(true);
            return;
          }
          setOpen((prev) => !prev);
        }}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            setOpen(false);
          }
        }}
        className="inline-flex items-center justify-center rounded-full p-0.5 text-[#59656C] hover:text-[#11181C] dark:text-slate-400 dark:hover:text-slate-200 focus:outline-none focus:ring-1 focus:ring-[#047857] dark:focus:ring-sky-400 cursor-pointer transition-colors"
      >
        <HelpCircle className="h-3.5 w-3.5" aria-hidden="true" />
      </button>
      {open && (
        <span
          id={tooltipId}
          role="tooltip"
          className={`absolute top-full mt-1.5 z-50 w-64 rounded-lg border border-[#C7CDC5] bg-white/98 text-[#11181C] dark:border-slate-700 dark:bg-slate-950/95 dark:text-slate-200 p-2.5 text-left text-[11px] leading-relaxed shadow-xl pointer-events-none ${alignClass}`}
        >
          <span className="block font-semibold text-[#11181C] dark:text-white mb-0.5">{label}</span>
          <span className="block text-[#59656C] dark:text-slate-300 font-normal normal-case tracking-normal">
            {description}
          </span>
          {healthyRange && (
            <span className="block mt-1.5 pt-1 border-t border-[#E2E5E1] dark:border-slate-800 text-[10px] text-[#046C4E] dark:text-emerald-300 font-normal normal-case tracking-normal">
              {healthyRange}
            </span>
          )}
        </span>
      )}
    </span>
  );
}
