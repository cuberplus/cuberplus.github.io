import { useId, type ReactNode } from 'react';
import { InfoTip } from '../../shared/Components/InfoTip';

export default function EditButton({ label, help, name = label, disabled, onClick, graphic }: {
  label: string; help: string; name?: string; disabled: boolean; onClick: () => void; graphic?: ReactNode;
}) {
  const description = useId();
  return <span className="explorer-edit-action">
    <button type="button" className="btn btn-outline-primary" aria-label={name} aria-describedby={description} disabled={disabled} onClick={onClick}>{graphic}<span>{label}</span></button>
    <InfoTip>{help}</InfoTip>
    <span id={description} className="visually-hidden">{help}</span>
  </span>;
}
