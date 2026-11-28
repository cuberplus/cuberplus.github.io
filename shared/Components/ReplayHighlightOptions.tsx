import { useContext, useId } from 'react';
import { SettingsContext } from '../navigation/settings';
import { InfoTip } from './InfoTip';
import { TOOLTIPS } from '../tooltips';
export function ReplayHighlightOptions() {
  const { replayHighlight, setReplayHighlight } = useContext(SettingsContext);
  const id = useId();
  return <div className="replay-highlight-options d-flex align-items-center gap-1 mt-3">
    <InfoTip>{TOOLTIPS.replayHighlightOptions.overview}</InfoTip><label htmlFor={id}>Replay highlight:</label>
    <select id={id} aria-label="Replay highlight" className="form-select" value={replayHighlight} onChange={event => setReplayHighlight(event.target.value)}>
    <option value="none">No highlight</option><option value="current">Current step</option><option value="suggested">Suggested</option>
    </select>
  </div>;
}
