import { useId, useState } from 'react';
import { categories, type AlgorithmCase, type Category } from './algorithms';
import { getAlgorithms } from './customAlgorithms';
import { caseLabel, caseNumber } from './caseLabels';
import CaseImage from './CaseImage';
import './casePicker.css';

export default function CasePicker({ selected, single = false, change, catalog = getAlgorithms(), initialCategory, action = 'Practice' }: {
  selected: string[]; single?: boolean; change: (key: string) => void; catalog?: AlgorithmCase[]; initialCategory?: Category; action?: 'Practice' | 'Select';
}) {
  const name = useId();
  const [opened, setOpened] = useState<Set<Category>>(() => new Set(initialCategory ? [initialCategory] : []));
  return <fieldset className="trainer-picker"><legend className="h6">{single ? 'Case' : 'Cases'}</legend>
    {categories.map(category => <details className="trainer-category" key={category} open={opened.has(category)}>
      <summary onClick={event => {
        event.preventDefault();
        setOpened(previous => { const next = new Set(previous); if (next.has(category)) next.delete(category); else next.add(category); return next; });
      }}><CaseImage category={category} id={category === 'PLL' ? 'T' : '1'} /><span>{category} cases ({selected.filter(key => key.startsWith(`${category}-`)).length} selected)</span></summary>
      {opened.has(category) && <div className="trainer-case-picker">{catalog.filter(item => item.category === category)
        .sort((a, b) => category === 'OF2L' ? Number(caseNumber(a)) - Number(caseNumber(b)) : 0).map(item => {
        const key = `${item.category}-${item.id}`;
        if (single) return <button key={key} type="button" className="trainer-case-choice trainer-case-card" aria-label={`${action} ${caseLabel(item)}`} aria-pressed={selected.includes(key)} onClick={() => change(key)}>
          <CaseImage category={item.category} id={item.id} /><strong>{caseLabel(item)}</strong>
        </button>;
        return <label key={key} htmlFor={`${name}-${key}`} className="trainer-case-choice">
          <input id={`${name}-${key}`} type="checkbox" name={name} value={key} aria-label={caseLabel(item)}
            checked={selected.includes(key)} onChange={() => change(key)} />
          <span className="trainer-case-card"><CaseImage category={item.category} id={item.id} /><strong>{caseLabel(item)}</strong>
            <svg className="trainer-case-check" viewBox="0 0 48 48" aria-hidden="true"><circle cx="24" cy="24" r="22" /><path d="m12 24 8 8 16-17" /></svg>
          </span>
        </label>;
      })}</div>}
    </details>)}
  </fieldset>;
}
