"use client";

import { useId } from "react";
import type { LucideIcon } from "lucide-react";

export type SectionNavItem<T extends string> = {
  value: T;
  label: string;
  icon: LucideIcon;
  group: string;
};

export function SectionNav<T extends string>({ label, items, value, onChange }: {
  label: string;
  items: SectionNavItem<T>[];
  value: T;
  onChange: (value: T) => void;
}) {
  const id = useId();
  const groups = [...new Set(items.map(item => item.group))];
  return <nav className="rd-section-nav" aria-label={label}>
    <label className="rd-section-nav-select" htmlFor={id}>{label}
      <select id={id} value={value} onChange={event => {
        const item = items.find(item => item.value === event.target.value);
        if (item) onChange(item.value);
      }}>
        {groups.map(group => <optgroup key={group} label={group}>
          {items.filter(item => item.group === group).map(item =>
            <option key={item.value} value={item.value}>{item.label}</option>)}
        </optgroup>)}
      </select>
    </label>
    <div className="rd-section-nav-groups">
      {groups.map(group => <div className="rd-section-nav-group" key={group}>
        <span>{group}</span>
        {items.filter(item => item.group === group).map(({ value: next, label: title, icon: Icon }) =>
          <button type="button" key={next} aria-current={value === next ? "page" : undefined}
            onClick={() => onChange(next)}><Icon size={16} aria-hidden="true" /><span>{title}</span></button>)}
      </div>)}
    </div>
  </nav>;
}
