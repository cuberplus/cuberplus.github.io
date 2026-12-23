import { Fragment, type ReactNode } from 'react';
import type { IllustratedCase } from './algorithms';
import { caseGroupLabel, caseGroupPath } from './caseGroups';

interface Props {
  entries: IllustratedCase[];
  expanded: boolean;
  open: ReadonlySet<string>;
  onToggle: (key: string, expanded: boolean) => void;
  children: (entry: IllustratedCase) => ReactNode;
  level?: number;
}

export default function DatabaseGroups({ entries, expanded, open, onToggle, children, level = 0 }: Props) {
  if (!entries.length) return null;
  if (caseGroupPath(entries[0])[level] === undefined) return <>{entries.map(children)}</>;
  const groups = new Map<string, IllustratedCase[]>();
  for (const entry of entries) {
    const group = caseGroupPath(entry)[level];
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group)!.push(entry);
  }
  return <>{[...groups].map(([group, cases]) => {
    const key = `${cases[0].category}:${group}`, single = groups.size === 1;
    const content = (single || expanded || open.has(key)) &&
      <DatabaseGroups entries={cases} expanded={expanded} open={open} onToggle={onToggle} level={level + 1}>{children}</DatabaseGroups>;
    return single ? <Fragment key={key}>{content}</Fragment> :
      <details className="database-property" key={key} open={expanded || open.has(key)}
        onToggle={event => { if (!expanded) onToggle(key, event.currentTarget.open); }}>
        <summary>{caseGroupLabel(group || 'Other cases')}<span className="database-count">{cases.length} cases</span></summary>
        {content}
      </details>;
  })}</>;
}
