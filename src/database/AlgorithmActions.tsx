import { useId, useRef } from 'react';
import { usePageDialog } from '@cuberplus/navigation';
import { trainingLink } from '../trainer/cases';
import { formatAlgorithm } from './formatAlgorithm';
import { Alg } from 'cubing/alg';

export default function AlgorithmActions({ caseKey, label, algorithm, close }: {
  caseKey: string; label: string; algorithm: string; close: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null), title = useId();
  usePageDialog(dialog);
  return <dialog ref={dialog} className="panel options-dialog algorithm-actions" aria-labelledby={title}
    onCancel={event => event.stopPropagation()} onClose={event => { if (event.target === event.currentTarget) close(); }}>
    <div className="d-flex justify-content-between align-items-center gap-3 mb-3">
      <h1 id={title} className="h4 mb-0">{label} algorithm</h1>
      <button type="button" className="btn-close" aria-label="Close algorithm actions" autoFocus onClick={() => dialog.current?.close()} />
    </div>
    <p className="algorithm-action-notation">{formatAlgorithm(algorithm)}</p>
    <div className="d-flex flex-wrap gap-2">
      <a className="btn btn-primary" href={trainingLink(caseKey, algorithm)} onClick={() => dialog.current?.close()}>Train</a>
      <a className="btn btn-outline-primary" href={`/explorer/?${new URLSearchParams({ alg: algorithm, setup: caseKey.startsWith('Patterns-') ? '' : new Alg(algorithm).invert().toString() })}`} onClick={() => dialog.current?.close()}>Explore</a>
    </div>
  </dialog>;
}
