import { useContext, useEffect, useMemo, useRef, useState } from 'react';
import Navigation, { Footer, PageLocation, PageVisible, SettingsContext } from '@cuberplus/navigation';
import { Alg } from 'cubing/alg';
import { TwistyPlayer } from 'cubing/twisty';
import { InfoTip } from '../../shared/Components/InfoTip';
import { lowercaseWideMoves } from '../../shared/cube/notation';
import AlgorithmImport from './AlgorithmImport';
import PlaybackControls from './PlaybackControls';
import { mirrorAlgorithm, reverseAlgorithm, rotateAlgorithm, rotationMoves } from './algorithmOperations';
import EditButton from './EditButton';
import CubeRotationImage, { rotationHelp } from './CubeRotationImage';
import SmartCubeRecorder from './SmartCubeRecorder';
import { CubeConnectionMenu } from '../../shared/Components/CubeConnection';
import { capturePlaybackPosition, restorePlaybackPosition, snapshotPlayback, type PlaybackPosition } from './playbackPosition';
import SolveControls from './SolveControls';
import './explorer.css';

function parse(value: string): { alg: Alg; error: string } {
  try { return { alg: new Alg(value), error: '' }; }
  catch { return { alg: new Alg(), error: 'Check the notation. Use moves such as R U R\', rotations, wide turns, commutators, or repetitions such as (R U R\' U\')100.' }; }
}

export default function CubeExplorer() {
  const address = useContext(PageLocation);
  const visible = useContext(PageVisible);
  const { isDark } = useContext(SettingsContext);
  const [setup, setSetup] = useState(''), [moves, setMoves] = useState('');
  const [ready, setReady] = useState(false);
  const [recordingActive, setRecordingActive] = useState(false);
  const host = useRef<HTMLDivElement>(null), player = useRef<TwistyPlayer | null>(null);
  const importDialog = useRef<HTMLDialogElement>(null);
  const [playerError, setPlayerError] = useState('');
  const editPosition = useRef<Promise<PlaybackPosition> | 'end' | null>(null);
  const recording = useRef(false), recordingStartsLine = useRef(true);
  const currentNotation = useRef({ setup, moves, visible }); currentNotation.current = { setup, moves, visible };
  const parsedSetup = useMemo(() => parse(setup), [setup]), parsedMoves = useMemo(() => parse(moves), [moves]);
  useEffect(() => {
    const query = new URLSearchParams(address.split('?')[1] ?? location.search);
    if (query.has('alg')) {
      const moves = lowercaseWideMoves(query.get('alg')!);
      setMoves(moves); setSetup(lowercaseWideMoves(query.get('setup') ?? parse(moves).alg.invert().toString()));
    }
  }, [address]);
  useEffect(() => {
    const element = new TwistyPlayer({ puzzle: '3x3x3', visualization: '3D', background: 'none', controlPanel: 'none', hintFacelets: 'floating', viewerLink: 'none' });
    element.contentWrapper.style.background = 'none';
    host.current?.appendChild(element); player.current = element;
    return () => { element.pause(); element.remove(); player.current = null; };
  }, []);
  useEffect(() => {
    if (!player.current) return;
    player.current.colorScheme = isDark ? 'dark' : 'light';
  }, [isDark]);
  useEffect(() => { if (!visible) player.current?.pause(); }, [visible]);
  useEffect(() => {
    const element = player.current;
    const position = editPosition.current; editPosition.current = null;
    setReady(false);
    element?.pause();
    if (!element || parsedSetup.error || parsedMoves.error) return;
    let active = true;
    void import('../../timer/src/Core/puzzle').then(async ({ loadCube }) => {
      const cube = await loadCube();
      cube.solved().applyAlg(parsedSetup.alg).applyAlg(parsedMoves.alg);
      if (!active) return;
      element.pause();
      element.experimentalSetupAlg = parsedSetup.alg;
      element.alg = parsedMoves.alg;
      if (position === 'end' || recording.current) element.jumpToEnd();
      else if (position) {
        const [saved, indexer] = await Promise.all([position, element.experimentalModel.indexer.get()]);
        if (!active) return;
        element.timestamp = restorePlaybackPosition(indexer, saved);
      } else element.jumpToStart();
      setPlayerError('');
      setReady(true);
    }).catch(() => { if (active) setPlayerError('This notation contains a move that is not supported on a 3x3 cube.'); });
    return () => { active = false; };
  }, [parsedSetup, parsedMoves]);
  function applyEdit(nextSetup: string, nextMoves: string) {
    nextSetup = lowercaseWideMoves(nextSetup); nextMoves = lowercaseWideMoves(nextMoves);
    if (nextSetup === setup && nextMoves === moves) return;
    const element = player.current;
    element?.pause();
    editPosition.current = element ? Promise.all([element.experimentalModel.indexer.get(), element.experimentalModel.detailedTimelineInfo.get()])
      .then(([indexer, timeline]) => capturePlaybackPosition(indexer, timeline.timestamp, timeline.atEnd)) : null;
    setSetup(nextSetup); setMoves(nextMoves);
  }
  function editMoves(transform: (alg: Alg) => Alg, scope: 'moves' | 'both' = 'moves') {
    try { applyEdit(scope === 'both' ? transform(parsedSetup.alg).toString() : setup, transform(parsedMoves.alg).toString()); }
    catch (failure) { setPlayerError(failure instanceof Error ? failure.message : 'These moves could not be transformed.'); }
  }
  const editable = !parsedMoves.error && !playerError && !!moves.trim();
  const rotatable = !parsedSetup.error && !parsedMoves.error && !playerError && !!(setup.trim() || moves.trim());
  return <div className="cuberplus-page explorer-page">
    <header className="cuberplus-header"><Navigation current="explorer" /></header>
    <main className="container-fluid py-4">
      <div className="page-heading"><h1 className="route-heading">Cube Explorer</h1><div className="page-actions"><CubeConnectionMenu /></div></div>
      <div className="cube-explorer-layout" data-no-swipe>
        <section className="card explorer-cube" aria-label="Interactive cube">
          <div ref={host} className="explorer-player" />
          <PlaybackControls player={player} ready={ready && !!moves.trim()} />
        </section>
        <section className="card p-3 p-md-4 explorer-editor" aria-label="Algorithm editor">
          <div className="d-flex align-items-center gap-2"><h2 className="h5 mb-0">Setup</h2><InfoTip>Applied before playback starts. Drag the cube to change the view, then choose Explore to animate all moves.</InfoTip></div>
          <label htmlFor="explorer-setup" className="visually-hidden">Setup notation</label>
          <textarea id="explorer-setup" className="form-control" rows={2} value={setup} spellCheck={false} autoCapitalize="off" autoCorrect="off" onChange={event => setSetup(event.target.value)} onBlur={() => applyEdit(lowercaseWideMoves(setup), moves)} aria-invalid={!!parsedSetup.error} aria-describedby={parsedSetup.error ? 'explorer-error' : undefined} placeholder="Optional setup moves" />
          <div className="d-flex align-items-center gap-2"><h2 className="h5 mb-0">Moves</h2><InfoTip>Repeat a sequence with standard notation such as (R U R' U')100. Commutators [R, U] and conjugates [R: U] also work.</InfoTip></div>
          <label htmlFor="explorer-moves" className="visually-hidden">Move notation</label>
          <textarea id="explorer-moves" className="form-control" rows={5} value={moves} spellCheck={false} autoCapitalize="off" autoCorrect="off" onChange={event => setMoves(event.target.value)} onBlur={() => applyEdit(setup, lowercaseWideMoves(moves))} aria-invalid={!!parsedMoves.error || !!playerError} aria-describedby={parsedMoves.error || playerError ? 'explorer-error' : undefined} placeholder="R U R' U'" />
          {(parsedSetup.error || parsedMoves.error || playerError) && <p id="explorer-error" role="alert" className="text-danger mb-0">{parsedSetup.error || parsedMoves.error || playerError}</p>}
          <div className="d-flex flex-wrap gap-2">
            <button type="button" className="btn btn-primary" disabled={!ready || !moves.trim()} onClick={() => { player.current?.jumpToStart(); player.current?.play(); }}>Explore</button>
            <button type="button" className="btn btn-outline-primary" onClick={() => importDialog.current?.showModal()}>Import from database</button>
            <SmartCubeRecorder onRecordingChange={active => {
              recording.current = active; setRecordingActive(active);
              if (active) { recordingStartsLine.current = true; player.current?.pause(); player.current?.jumpToEnd(); }
            }} record={move => {
              const startsLine = recordingStartsLine.current; recordingStartsLine.current = false;
              editPosition.current = 'end';
              setMoves(previous => `${previous.trim()}${startsLine || previous.split('\n').at(-1)?.includes('//') ? '\n' : ' '}${move}`.trim());
            }} />
          </div>
          <SolveControls disabled={!ready || recordingActive || !!parsedSetup.error || !!parsedMoves.error || !!playerError}
            revision={`${setup}\0${moves}`} snapshot={async () => {
              if (!player.current) throw new Error('The cube is not ready.');
              return snapshotPlayback(player.current, setup, moves);
            }} apply={async (snapshot, solution) => {
              const element = player.current;
              if (!element) throw new Error('The cube is not ready.');
              const latest = currentNotation.current;
              if (!latest.visible || recording.current || latest.setup !== snapshot.setup || latest.moves !== snapshot.moves) {
                throw new Error('The notation changed during the search. Solve again from the end of Moves.');
              }
              element.pause();
              editPosition.current = Promise.resolve({ index: snapshot.count, fraction: 0 });
              const comment = solution.label ? `// ${solution.label.replace(/[\r\n]/g, ' ')}\n` : '';
              setMoves(`${snapshot.moves}${snapshot.moves && !snapshot.moves.endsWith('\n') ? '\n' : ''}${comment}${solution.algorithm}`);
            }} />
          <fieldset>
            <legend className="h6">Edit moves</legend>
            <div className="explorer-edit-grid">
              <EditButton label="Mirror" help="Mirror Moves between right and left hands, for example R U R' U' becomes L' U' L U. Setup is unchanged." disabled={!editable} onClick={() => editMoves(mirrorAlgorithm)} />
              <EditButton label="Reverse order" help="Reverse the order of Moves without changing individual turn directions. Setup is unchanged." disabled={!editable} onClick={() => editMoves(reverseAlgorithm)} />
              <EditButton label="Invert moves" help="Create the inverse of Moves: reverse their order and each turn's direction to undo the algorithm. Setup is unchanged." disabled={!editable} onClick={() => editMoves(alg => alg.invert())} />
              <EditButton label="Create setup moves" help="Replace Setup with the inverse of Moves, so playing the full algorithm ends with a solved cube." disabled={!!parsedMoves.error || !moves.trim()} onClick={() => applyEdit(parsedMoves.alg.invert().toString(), moves)} />
              <EditButton label="Swap setup and moves" help="Exchange the contents of Setup and Moves without changing either sequence." disabled={!setup.trim() && !moves.trim()} onClick={() => applyEdit(moves, setup)} />
              <EditButton label="Reset cube" help="Clear both Setup and Moves and return the cube to its solved starting position." disabled={!setup.trim() && !moves.trim()} onClick={() => applyEdit('', '')} />
            </div>
          </fieldset>
          <fieldset>
            <legend className="h6">Rotate moves</legend>
            <div className="explorer-rotation-grid">
              {rotationMoves.map(rotation => <EditButton key={rotation} label={rotation} name={`Rotate ${rotation}`}
                help={rotationHelp(rotation)} graphic={<CubeRotationImage rotation={rotation} />}
                disabled={!rotatable} onClick={() => editMoves(alg => rotateAlgorithm(alg, rotation), 'both')} />)}
            </div>
          </fieldset>
        </section>
      </div>
    </main><Footer />
    <AlgorithmImport dialog={importDialog} canAppend={!parsedMoves.error} load={(algorithm, action) => {
      const next = lowercaseWideMoves(action === 'append' ? `${moves.trim()}\n${algorithm}`.trim() : algorithm);
      setMoves(next); setSetup(new Alg(next).invert().toString());
    }} />
  </div>;
}
