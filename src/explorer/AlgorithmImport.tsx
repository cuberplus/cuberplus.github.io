import { useEffect, useId, useState, type RefObject } from 'react';
import { usePageDialog } from '@cuberplus/navigation';
import { CATALOG_CHANGED, getAlgorithms } from '../database/customAlgorithms';
import { caseLabel } from '../database/caseLabels';
import CaseImage from '../database/CaseImage';
import CasePicker from '../database/CasePicker';

export type ImportAction = 'replace' | 'append';
export default function AlgorithmImport({ dialog, load, canAppend }: {
  dialog: RefObject<HTMLDialogElement>; load: (algorithm: string, action: ImportAction) => void; canAppend: boolean;
}) {
  const id = useId();
  usePageDialog(dialog, false);
  const [catalog, setCatalog] = useState(getAlgorithms);
  const [selected, setSelected] = useState('F2L-1'), [option, setOption] = useState(0);
  const entry = catalog.find(entry => `${entry.category}-${entry.id}` === selected) ?? catalog[0];
  const algorithm = entry?.options[option] ?? entry?.algorithm ?? '';
  useEffect(() => {
    const refresh = () => setCatalog(getAlgorithms());
    window.addEventListener(CATALOG_CHANGED, refresh); window.addEventListener('storage', refresh);
    return () => { window.removeEventListener(CATALOG_CHANGED, refresh); window.removeEventListener('storage', refresh); };
  }, []);
  function choose(action: ImportAction) { load(algorithm, action); dialog.current?.close(); }
  return <dialog ref={dialog} className="panel options-dialog explorer-import" aria-labelledby={`${id}-title`}>
    <div className="d-flex justify-content-between align-items-center gap-3 mb-4">
      <h1 id={`${id}-title`} className="h4 mb-0">Import algorithm</h1>
      <button type="button" className="btn-close" aria-label="Close algorithm import" onClick={() => dialog.current?.close()} />
    </div>
    <div className="d-grid gap-3">
      <div className="explorer-import-layout">
        <div className="explorer-case-browser">
          <CasePicker selected={[selected]} single action="Select" initialCategory="F2L" catalog={catalog} change={key => { setSelected(key); setOption(0); }} />
        </div>
        {entry && <fieldset className="explorer-algorithm-options">
          <legend className="h6">{caseLabel(entry)} algorithms</legend>
          <figure className="explorer-import-preview"><CaseImage category={entry.category} id={entry.id} /></figure>
          {entry.options.map((algorithm, index) => {
            const roles = Object.entries(entry.roles ?? {}).filter(([, value]) => value === algorithm).map(([role]) => role).join(' / ');
            return <label key={`${index}:${algorithm}`} className="explorer-algorithm-option">
              <input type="radio" name={`${id}-algorithm`} value={index} checked={option === index} onChange={() => setOption(index)} />
              <span>{roles && <strong className="d-block mb-1">{roles}</strong>}<span className="font-monospace">{algorithm}</span></span>
            </label>;
          })}
        </fieldset>}
      </div>
      <div className="d-flex flex-wrap gap-2">
        <button type="button" className="btn btn-primary" onClick={() => choose('replace')}>Load algorithm</button>
        <button type="button" className="btn btn-outline-primary" disabled={!canAppend} onClick={() => choose('append')}>Append moves</button>
      </div>
    </div>
  </dialog>;
}
