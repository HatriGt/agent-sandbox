import * as React from "react";
import { Popover as P } from "radix-ui";
import { Check, ChevronDown } from "lucide-react";
import { inputClass } from "@/components/ui/field";
import { cn } from "@/lib/utils";

/**
 * The console's own select: a field-shaped trigger (hairline + ring, like every input) that opens
 * a listbox in the menu surface (popover, e3 shadow, the 150 ms grow-in), one row per option with
 * a lead (a tier dot, a glyph), the label, a quiet note ("default") and a description line (a
 * masked key, a model id); a check marks the chosen row. ↑/↓ move, Enter picks, Escape closes,
 * the open list starts on the chosen row. Native <select>s are left to filter chips only.
 */
export interface SelectOption {
  id: string;
  label: React.ReactNode;
  /** Under the label, in the list; mono when `mono`. */
  description?: React.ReactNode;
  /** After the label, faint: "default", "not listed". Shown on the trigger too. */
  note?: string;
  /** A small glyph before the label (a tier dot). */
  lead?: React.ReactNode;
  disabled?: boolean;
  /** Rows with the same group get one faint heading above the first of them. */
  group?: string;
  /** What the trigger says when this is chosen; defaults to `label`. */
  short?: React.ReactNode;
}

export function Select({
  value,
  onChange,
  options,
  ariaLabel,
  placeholder = "Choose…",
  disabled,
  mono,
  align = "start",
  className,
  id,
  "aria-invalid": invalid,
  "aria-describedby": describedBy,
}: {
  value: string;
  onChange: (id: string) => void;
  options: SelectOption[];
  ariaLabel?: string;
  placeholder?: React.ReactNode;
  disabled?: boolean;
  /** Descriptions are machine data (ids, keys, URLs): set them in the mono face. */
  mono?: boolean;
  align?: "start" | "end";
  className?: string;
  id?: string;
  "aria-invalid"?: boolean;
  "aria-describedby"?: string;
}) {
  const [open, setOpen] = React.useState(false);
  const refs = React.useRef<(HTMLButtonElement | null)[]>([]);
  const chosen = options.find((o) => o.id === value);
  const enabled = options.map((o, i) => (o.disabled ? -1 : i)).filter((i) => i >= 0);
  const focusAt = (i: number) => refs.current[i]?.focus();
  const onKeyDown = (e: React.KeyboardEvent) => {
    const cur = refs.current.findIndex((el) => el === document.activeElement);
    const pos = enabled.indexOf(cur);
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const next = e.key === "ArrowDown" ? enabled[Math.min(pos + 1, enabled.length - 1)] : enabled[Math.max(pos - 1, 0)];
      if (next !== undefined) focusAt(next);
    } else if (e.key === "Home" || e.key === "End") {
      e.preventDefault();
      focusAt(e.key === "Home" ? enabled[0] : enabled[enabled.length - 1]);
    }
  };
  return (
    <P.Root open={open} onOpenChange={setOpen}>
      <P.Trigger asChild>
        <button
          type="button"
          id={id}
          role="combobox"
          aria-haspopup="listbox"
          aria-expanded={open}
          aria-label={ariaLabel}
          aria-invalid={invalid}
          aria-describedby={describedBy}
          disabled={disabled}
          data-value={value}
          className={cn(inputClass, "flex cursor-pointer items-center gap-2.5 text-left data-[state=open]:border-ring data-[state=open]:ring-2 data-[state=open]:ring-ring/40", className)}
        >
          {chosen?.lead}
          <span className={cn("min-w-0 flex-1 truncate", chosen ? "text-foreground" : "text-muted-foreground")}>
            {chosen ? (chosen.short ?? chosen.label) : placeholder}
            {chosen?.note && <span className="text-faint ml-1.5 text-micro">{chosen.note}</span>}
          </span>
          <ChevronDown className={cn("text-muted-foreground size-4 shrink-0 transition-transform duration-150", open && "rotate-180")} aria-hidden />
        </button>
      </P.Trigger>
      <P.Portal>
        <P.Content
          align={align}
          sideOffset={6}
          collisionPadding={8}
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            const i = options.findIndex((o) => o.id === value && !o.disabled);
            focusAt(i >= 0 ? i : (enabled[0] ?? 0));
          }}
          className={cn(
            "bg-popover text-popover-foreground z-50 w-(--radix-popover-trigger-width) min-w-[14rem] rounded-xl border p-1.5 shadow-e3 outline-none",
            "data-[state=open]:animate-in data-[state=open]:fade-in-0 origin-(--radix-popover-content-transform-origin) data-[state=open]:zoom-in-95 data-[state=open]:duration-150 data-[state=open]:ease-[cubic-bezier(0.22,1,0.36,1)] data-[state=closed]:animate-out data-[state=closed]:zoom-out-[0.97] data-[state=closed]:duration-100 data-[state=closed]:fade-out-0"
          )}
        >
          <div role="listbox" aria-label={ariaLabel} className="max-h-72 overflow-y-auto overscroll-contain" onKeyDown={onKeyDown}>
            {options.map((o, i) => {
              const on = o.id === value;
              const head = o.group && o.group !== options[i - 1]?.group ? o.group : null;
              return (
                <React.Fragment key={o.id || "__none"}>
                  {head && <div className={cn("text-faint px-2 pb-1 text-micro", i > 0 ? "mt-1.5 border-t pt-2" : "pt-1")}>{head}</div>}
                  <button
                    ref={(el) => {
                      refs.current[i] = el;
                    }}
                    type="button"
                    role="option"
                    aria-selected={on}
                    disabled={o.disabled}
                    onClick={() => {
                      onChange(o.id);
                      setOpen(false);
                    }}
                    className={cn(
                      "flex w-full cursor-pointer items-center gap-2.5 rounded-md px-2 py-1.5 text-left outline-none select-none transition-[background-color] duration-100",
                      "hover:bg-accent focus-visible:bg-accent disabled:pointer-events-none disabled:opacity-40",
                      on && "bg-muted/50"
                    )}
                  >
                    {o.lead}
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="text-foreground truncate text-meta">
                        {o.label}
                        {o.note && <span className="text-faint ml-1.5 text-micro">{o.note}</span>}
                      </span>
                      {o.description && <span className={cn("text-faint truncate text-micro", mono && "font-mono")}>{o.description}</span>}
                    </span>
                    {on && <Check className="text-foreground size-3.5 shrink-0" strokeWidth={2.5} aria-hidden />}
                  </button>
                </React.Fragment>
              );
            })}
          </div>
        </P.Content>
      </P.Portal>
    </P.Root>
  );
}
