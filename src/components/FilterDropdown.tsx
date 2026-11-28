import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Check, ChevronDown } from "lucide-react";

import { reduceListboxKey } from "./listboxNavigation";

export function FilterDropdown<Value extends string>({
  value,
  options,
  label,
  hint,
  icon,
  onChange,
}: {
  value: Value;
  options: ReadonlyArray<{ value: Value; label: string }>;
  label: string;
  hint: string;
  icon: ReactNode;
  onChange: (next: Value) => void;
}) {
  const listboxId = useId();
  const containerRef = useRef<HTMLDivElement>(null);
  const currentIndex = Math.max(
    options.findIndex((option) => option.value === value),
    0,
  );
  const [state, setState] = useState({ open: false, activeIndex: currentIndex });
  const stateRef = useRef(state);
  stateRef.current = state;
  const active = value !== "all";
  const current = options[currentIndex];

  useEffect(() => {
    if (!state.open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!containerRef.current?.contains(event.target as Node)) {
        setState((previous) => ({ ...previous, open: false }));
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [state.open]);

  const commit = (index: number) => {
    const next = { open: false, activeIndex: index };
    stateRef.current = next;
    setState(next);
    const selected = options[index].value;
    onChange(selected);
  };

  return (
    <div
      className={`range-filter${active ? " is-active" : ""}${state.open ? " is-open" : ""}`}
      ref={containerRef}
    >
      <button
        type="button"
        className="range-filter__trigger"
        aria-haspopup="listbox"
        aria-expanded={state.open}
        aria-controls={state.open ? listboxId : undefined}
        aria-label={`${label}，当前${current.label}`}
        title={hint}
        onClick={() =>
          setState((previous) => ({
            open: !previous.open,
            activeIndex: previous.open ? previous.activeIndex : currentIndex,
          }))
        }
        onKeyDown={(event) => {
          const currentState = stateRef.current.open
            ? stateRef.current
            : { open: false, activeIndex: currentIndex };
          const action = reduceListboxKey(currentState, event.key, options.length);
          if (action.preventDefault) event.preventDefault();
          if (action.commit) {
            commit(action.next.activeIndex);
            return;
          }
          stateRef.current = action.next;
          setState(action.next);
        }}
      >
        {icon}
        <span className="range-filter__label">{label}</span>
        <span className="range-filter__value">{current.label}</span>
        <ChevronDown size={16} strokeWidth={2} aria-hidden="true" />
      </button>

      {state.open ? (
        <ul className="range-filter__menu" id={listboxId} role="listbox" aria-label={label}>
          {options.map((option, index) => (
            <li
              key={option.value}
              role="option"
              aria-selected={option.value === value}
              className={`range-filter__option${
                index === state.activeIndex ? " is-active" : ""
              }`}
              onPointerDown={(event) => event.preventDefault()}
              onClick={() => commit(index)}
              onPointerEnter={() =>
                setState((previous) => ({ ...previous, activeIndex: index }))
              }
            >
              <span className="range-filter__check" aria-hidden="true">
                {option.value === value ? <Check size={15} strokeWidth={2.4} /> : null}
              </span>
              {option.label}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
