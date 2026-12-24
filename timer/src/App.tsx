import { Fragment, useContext, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState, type CSSProperties } from 'react';
import Navigation, { Footer, PageLocation, PageVisible, SettingsContext, usePageDialog } from '@cuberplus/navigation';
import { cubeConnection, useCubeConnection, type CubeEvent } from '../../shared/cube/connection';
import { CubeButton, CubeSetupDialog, useCubeMac } from '../../shared/Components/CubeConnection';
import { PageOptionsButton } from '../../shared/Components/PageOptionsButton';
import { TimerEngine, inspectionPenalty, solveTime, type Solve } from './Core/engine';
import { PB_CATEGORIES, PB_NOTIFICATION_SETTINGS, readPbNotifications, type PbNotificationMode, type PbNotifications } from './Core/pbNotifications';
import { inverse, loadCube, movesOf, simplifyMoves, SOLVED, type Cube } from './Core/puzzle';
import { readSessionScramblers, SESSION_SCRAMBLERS, sessionScramble, type Scrambler } from './Core/scramblers';
import { averageDetails, cacheSessionStats, dailyStreakNotification, dailyStreakSolves, deleteSolve, formatTime, newPersonalBests, numberedSolves, personalBestNotifications, readSolve, readSolves, readSolveSummaries, readSessionNames, readLatestSolve, recordTime, recoverLocalSolves, saveSolves, sessionStats, turns, updateSession } from './Data/storage';
import { dataTask } from '../../shared/workers/dataClient';
import { userBackupJSON, validateUserBackup } from '../../src/cloud/userBackup';
import { restoreSettings } from '../../src/cloud/backupSettings';
import { AverageDetails, averageSnapshot, averageText } from './Components/AverageDetails';
import { ShareButton } from '../../src/sharing/ShareButton';
import { singleSnapshot } from '../../src/sharing/snapshot';
import { singleText } from '../../src/sharing/text';
import { ActionIcon } from '../../shared/Components/ActionIcon';
import { CubeView } from './Components/CubeView';
import { Replay } from './Components/Replay';
import { SolveTimeline } from './Components/SolveTimeline';
import { SolveMistakes } from './Components/SolveMistakes';
import { ReplayHighlightOptions } from '../../shared/Components/ReplayHighlightOptions';
import { InfoTip } from '../../shared/Components/InfoTip';
import { NotificationClose } from '../../shared/Components/NotificationClose';
import { Notification, Notifications } from '../../shared/Components/Notifications';
import { PbNotification } from './Components/PbNotification';
import { developerChanged, jsonBackupEnabled, simulationEnabled } from '../../src/developer/local';
import { latestSolves } from '../../shared/Components/SolveLimit';
import { SessionPicker } from './Components/SessionPicker';
import { noteCloudSolve } from '../../src/cloud/backup';
import { relativeTime } from './Data/relativeTime';
import { BreakReminder } from './Components/BreakReminder';
import { BREAK_ACTIVE, BREAK_CHANGED, BREAK_SETTINGS, breakReason, readBreakSettings, readTimerBreak } from './Core/breakReminder';
import { TOOLTIPS } from '../../shared/tooltips';
import { useSolveMetrics } from '../../shared/statistics/useSolveMetrics';
import { ExportNotification } from '../../shared/Components/ExportNotification';
import { TimerMarquee } from './Components/TimerMarquee';
import { ScrambleCorrections, scrambleBounds } from './Components/ScrambleCorrections';

const errorText = (error: Error): string => error.message || 'The operation failed.';
const historyColumns = [
  { key: 'number', label: 'Solve' },
  { key: 'duration', label: 'Time' },
  { key: 'turns', label: 'Turns' },
  { key: 'tps', label: 'TPS' },
  { key: 'fluency', label: 'Fluency' },
] as const;
type HistoryColumn = typeof historyColumns[number]['key'];
type HiddenVisuals = { timer: boolean; cube: boolean; progressBar: boolean; marqueeLights: boolean };
const hiddenVisualOptions = [['timer', 'Timer'], ['cube', 'Cube'], ['progressBar', 'Progress bar'], ['marqueeLights', 'Marquee lights']] as const;

function SolvePenalty({ solve }: { solve: Solve | null | undefined }) {
  if (solve?.status === 'incomplete') return <>{' '}<span className="badge text-bg-danger solve-penalty">DNF</span></>;
  if (solve?.status === 'complete' && solve.penalty) return <>{' '}<span className="badge text-bg-warning solve-penalty">+{solve.penalty / 1000}</span></>;
  return null;
}

function ScrambleInstructions({ timer, preparing, busy, refresh, abort }: {
  timer: TimerEngine | null; preparing: boolean; busy: boolean; refresh: () => void; abort: () => void;
}) {
  const recovering = timer?.phase === 'recovering', solving = timer?.phase === 'solving';
  const rerouted = !!timer && timer.instructions.join(' ') !== timer.scramble;
  const displayedMoves = timer && !preparing ? timer.instructions : [];
  const correctionMoves = timer?.phase === 'scrambling' || recovering ? timer.recovery : [];
  const parallelMoves = timer?.phase === 'scrambling' || recovering ? timer.parallelCorrections : [];
  const corrections = [...correctionMoves.map(move => ({ move, partial: false })), ...parallelMoves.map(move => ({ move, partial: true }))];
  const currentMoveClass = timer?.isPartialTurn ? 'current partial' : 'current';
  const content = useRef<HTMLDivElement>(null);
  const originalWidth = useRef<{ scramble: string; ratio: number } | null>(null);
  const scramble = timer?.scramble, instructions = displayedMoves.join(' ');
  useLayoutEffect(() => {
    const frame = content.current;
    if (!frame || !scramble || preparing) return;
    const measure = () => {
      const parent = frame.parentElement!;
      const style = getComputedStyle(parent);
      const available = parent.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
      const widths = Array.from(frame.querySelectorAll<HTMLElement>('.move:not(.correction)'), node => {
        const margins = getComputedStyle(node);
        return node.getBoundingClientRect().width + parseFloat(margins.marginLeft) + parseFloat(margins.marginRight);
      });
      if (!available || !widths.length) return;
      const total = widths.reduce((sum, width) => sum + width, 0);
      let prefix = 0;
      const twoLines = widths.length === 1 ? total : Math.min(...widths.slice(0, -1).map(width => {
        prefix += width;
        return Math.max(prefix, total - prefix);
      }));
      const original = originalWidth.current;
      const limit = rerouted && original && original.scramble === scramble ? available * original.ratio : available;
      frame.style.maxWidth = `${Math.min(available, Math.max(...widths, Math.min(limit, twoLines + .1)))}px`;
      const bounds = scrambleBounds(frame);
      if (!rerouted && bounds) originalWidth.current = { scramble, ratio: Math.min(1, (bounds.right - bounds.left) / available) };
    };
    measure();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    observer?.observe(frame.parentElement!);
    return () => observer?.disconnect();
  }, [scramble, instructions, rerouted, preparing]);
  const scrambleMoves = timer ? displayedMoves.map((move, i) =>
    <span key={i} className={`move ${timer.completed[i] ? 'done' : !corrections.length && i === timer.progress ? currentMoveClass : timer.isPartialMove(i) ? 'partial' : ''}`} aria-hidden={corrections.length > 0 && timer.completed[i] || undefined} title={timer.isPartialMove(i) ? TOOLTIPS.app.partialMove : undefined}>{move}</span>) : [];
  return <>
    {recovering && <p className="small text-secondary mb-2">Return the cube to solved</p>}
    <div className={`scramble mb-3${solving ? ' scramble-solving' : ''}`} aria-label="Scramble">
      <div ref={content} className={`scramble-content${displayedMoves.length ? ' scramble-content--moves' : ''}`} aria-hidden={solving}>
      {corrections.length > 0 && !preparing && <ScrambleCorrections moves={corrections} progress={timer?.progress ?? 0} />}
      {timer && displayedMoves.length ? <span role="group" aria-label={recovering ? 'Path to solved' : rerouted ? 'Path to scrambled state' : 'Original scramble'}>{scrambleMoves}</span>
        : !timer || timer.phase === 'disconnected' ? <span className="text-secondary">Connect a cube to generate a scramble.</span> : null}
      </div>
      {solving && <div className="scramble-placeholder text-secondary">
        <span role="status">Scrambles hidden while solving</span>
        <button className="btn btn-sm btn-outline-warning" onClick={abort}>Abort solve</button>
      </div>}
      <button className={`btn btn-sm btn-outline-secondary scramble-refresh${solving ? ' invisible' : ''}`} aria-label="New scramble" title={TOOLTIPS.app.newScramble} aria-hidden={solving} disabled={busy || !timer || !['scrambling', 'ready', 'finished'].includes(timer.phase)} onClick={refresh}>
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
          <path d="M20 6v5h-5M20 11a8 8 0 1 0-2.3 6.7" />
        </svg>
      </button>
    </div>
  </>;
}

export default function App() {
  const address = useContext(PageLocation);
  const visible = useRef(true); visible.current = useContext(PageVisible);
  const sharedCube = useCubeConnection();
  const trainerActive = sharedCube.practicing || /^\/trainer(?:\/|$)/.test(address || location.pathname);
  const acceptingMoves = useRef(!trainerActive);
  acceptingMoves.current = !trainerActive;
  const [, render] = useReducer((n: number) => n + 1, 0);
  const [cube, setCube] = useState<Cube | null>(null);
  const [history, setHistory] = useState<Solve[]>([]);
  const [knownSessions, setKnownSessions] = useState<string[]>([]);
  const loadedScope = useRef<{ session?: string } | null>(null);
  const [celebrations, setCelebrations] = useState<{ id: string; name: string; time: number; solve: Solve; average: ReturnType<typeof averageDetails> }[]>([]);
  const [streaks, setStreaks] = useState<{ id: string; current: number; label: string; solves: Solve[] }[]>([]);
  const [streakDetails, setStreakDetails] = useState<{ label: string; solves: Solve[] } | null>(null);
  const [average, setAverage] = useState<ReturnType<typeof averageDetails>>(null);
  const [historySort, setHistorySort] = useState<{ column: HistoryColumn; direction: 'ascending' | 'descending' }>({ column: 'number', direction: 'descending' });
  const [error, setError] = useState('');
  const [csvExport, setCsvExport] = useState<{ working: boolean; url?: string; filename?: string; error?: string }>();
  const csvUrl = useRef('');
  const exportingCsv = useRef(false);
  useEffect(() => () => { if (csvUrl.current) URL.revokeObjectURL(csvUrl.current); }, []);
  const [storage, setStorage] = useState('Loading local history...');
  const [historyReady, setHistoryReady] = useState(false), historyLoading = useRef<Promise<void>>(Promise.resolve());
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [demo, setDemo] = useState(false);
  const [developerSimulation, setDeveloperSimulation] = useState(simulationEnabled);
  const [developerJsonBackup, setDeveloperJsonBackup] = useState(jsonBackupEnabled);
  useEffect(() => {
    const update = () => { setDeveloperSimulation(simulationEnabled()); setDeveloperJsonBackup(jsonBackupEnabled()); };
    window.addEventListener(developerChanged, update);
    return () => window.removeEventListener(developerChanged, update);
  }, []);
  const [battery, setBattery] = useState<number | null>(null);
  const [mac, setMac] = useCubeMac();
  const { theme, precision, solveLimit, session: selectedSession, setSession, allSessions, setAllSessions, showFluency } = useContext(SettingsContext);
  const fluencyMetrics = useSolveMetrics(history, { highlight: false });
  const [overTurnPenalty, setOverTurnPenalty] = useState(() => { try { return localStorage.getItem('timer-over-turn-penalty') === 'true'; } catch { return false; } });
  const [inspection, setInspection] = useState(() => { try { return localStorage.getItem('timer-inspection') === 'true'; } catch { return false; } });
  const [inspectionReadiness, setInspectionReadiness] = useState(() => { try { return localStorage.getItem('timer-inspection-readiness') === 'true'; } catch { return false; } });
  const [minimumInspection, setMinimumInspection] = useState(() => {
    try { const value = Number(localStorage.getItem('timer-minimum-inspection')); return Number.isFinite(value) && value >= 0 && value <= 60 ? value : 0; } catch { return 0; }
  });
  const minimumInspectionRef = useRef(minimumInspection); minimumInspectionRef.current = minimumInspection;
  const breakSession = useRef({ name: selectedSession, startedAt: Date.now() });
  if (breakSession.current.name !== selectedSession) breakSession.current = { name: selectedSession, startedAt: Date.now() };
  const [timerBreak, setTimerBreak] = useState(readTimerBreak);
  const timerBreakRef = useRef(timerBreak);
  const [breakSettings, setBreakSettings] = useState(readBreakSettings);
  const [breakNow, setBreakNow] = useState(Date.now);
  const [pbNotifications, setPbNotifications] = useState(readPbNotifications);
  const allSessionsRef = useRef(allSessions); allSessionsRef.current = allSessions;
  const [historyNow, setHistoryNow] = useState(Date.now);
  useEffect(() => {
    setHistoryNow(Date.now());
    const clock = setInterval(() => setHistoryNow(Date.now()), 60000);
    return () => clearInterval(clock);
  }, [allSessions]);
  const [hiddenVisuals, setHiddenVisuals] = useState<HiddenVisuals>(() => {
    try {
      const hidden = JSON.parse(localStorage.getItem('timer-hide-distracting-visuals') ?? 'false') as Partial<HiddenVisuals> | boolean | null;
      if (typeof hidden !== 'object' || hidden === null) return { timer: hidden === true, cube: hidden === true, progressBar: hidden === true, marqueeLights: hidden === true };
      return { timer: hidden.timer === true, cube: hidden.cube === true, progressBar: hidden.progressBar === true,
        marqueeLights: hidden.marqueeLights === true || hidden.marqueeLights === undefined && hidden.timer === true && hidden.cube === true && hidden.progressBar === true };
    } catch { return { timer: false, cube: false, progressBar: false, marqueeLights: false }; }
  });
  const [retrying, setRetrying] = useState(false);
  const session = retrying ? 'Retries' : selectedSession;
  const [initialScramblers] = useState(readSessionScramblers), sessionScramblers = useRef(initialScramblers);
  const [historyPage, setHistoryPage] = useState(0);
  const [changingSession, setChangingSession] = useState(false);
  const sessionChange = useRef(false);
  const [createdSessions, setCreatedSessions] = useState<string[]>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('timer-sessions') ?? '[]') as string[];
      return Array.isArray(saved) ? saved.filter(name => typeof name === 'string' && name.trim() && name.length <= 100) : [];
    } catch { return []; }
  });
  const [replay, setReplay] = useState<Solve | null>(null);
  const engine = useRef<TimerEngine | null>(null);
  const historyRef = useRef<Solve[]>([]);
  const recordChecks = useRef(new Map<string, { solve: Solve; previous: Solve[]; timeout: ReturnType<typeof setTimeout> }>());
  const dailyRecords = useRef<{ date: string; records: string[] } | null>(null);
  const optionsDialog = useRef<HTMLDialogElement>(null);
  const setupDialog = useRef<HTMLDialogElement>(null);
  usePageDialog(optionsDialog, false);
  const bluetooth = useRef(cubeConnection.adapter);
  const writes = useRef(Promise.resolve());
  const queuedWrites = useRef(new Map<string, Solve>());
  const pending = useRef(0);
  const failedSaves = useRef(new Set<string>());
  const deletedSolves = useRef(new Set<string>());
  const generation = useRef(0);
  const scrambleAbort = useRef<AbortController | null>(null);
  const preparing = useRef(false);
  const resynchronizing = useRef(false);
  const calibrating = useRef(false);
  const queued = useRef<{ event: CubeEvent; hostTime: number }[]>([]);
  const mounted = useRef(true);
  const sessionRef = useRef(session);
  sessionRef.current = session;
  const retry = useRef<{ scramble: string; previousSession: string; id?: string } | null>(null);
  const overTurnPenaltyRef = useRef(overTurnPenalty);
  overTurnPenaltyRef.current = overTurnPenalty;
  const inspectionRef = useRef(inspection);
  inspectionRef.current = inspection;
  const pbNotificationsRef = useRef(pbNotifications);
  pbNotificationsRef.current = pbNotifications;

  function updateHistory(items: Solve[]) { historyRef.current = items; setHistory(items); }
  function sessionGenerator(name: string): Scrambler {
    return name !== 'Default' && Object.hasOwn(sessionScramblers.current, name) ? sessionScramblers.current[name] : 'default';
  }
  function selectSession(name: string) {
    const previous = sessionGenerator(sessionRef.current);
    sessionRef.current = name; setSession(name); setAllSessions(false);
    if (!retry.current && previous !== sessionGenerator(name)) { cancelPreparation(); void prepareScramble(); }
  }
  function createSession(name: string, scrambler: Scrambler) {
    const next = [...new Set([...createdSessions, name])];
    sessionScramblers.current = { ...sessionScramblers.current, [name]: scrambler };
    setCreatedSessions(next); selectSession(name);
    try { localStorage.setItem('timer-sessions', JSON.stringify(next)); localStorage.setItem(SESSION_SCRAMBLERS, JSON.stringify(sessionScramblers.current)); }
    catch { setError('Session created, but its name could not be saved in this browser.'); }
  }
  async function manageSession(name: string | null): Promise<boolean> {
    if (sessionChange.current || !historyReady || engine.current?.phase === 'solving' || retry.current) return false;
    const previous = sessionRef.current;
    if (name === previous) return true;
    if (name !== null && (!name.trim() || name.length > 100 || name === 'Retries' || sessions.includes(name) || name === 'Default')) {
      throw new Error('Choose a unique session name of 1 to 100 characters. Retries is reserved for retry attempts.');
    }
    const affected = new Set(historyRef.current.filter(solve => solve.session === previous).map(solve => solve.id));
    if (name === null && !window.confirm(`Are you sure you want to delete session "${previous}" and its ${affected.size.toLocaleString()} solve${affected.size === 1 ? '' : 's'}? This cannot be undone.`)) return false;
    sessionChange.current = true; setChangingSession(true);
    const task = writes.current.then(async () => {
      if (engine.current?.phase === 'solving' || retry.current) throw new Error('Finish or abort the current solve before changing sessions.');
      const next = [...new Set([...sessions.filter(session => session !== previous), ...(name === null ? [] : [name])])];
      const stored = localStorage.getItem('timer-sessions');
      const storedScramblers = localStorage.getItem(SESSION_SCRAMBLERS);
      const nextScramblers = { ...sessionScramblers.current, ...(name !== null && previous !== 'Default' ? { [name]: sessionGenerator(previous) } : {}) };
      delete nextScramblers[previous];
      localStorage.setItem('timer-sessions', JSON.stringify(next));
      try { localStorage.setItem(SESSION_SCRAMBLERS, JSON.stringify(nextScramblers)); await updateSession([...affected], name); }
      catch (failure) {
        if (stored === null) localStorage.removeItem('timer-sessions');
        else localStorage.setItem('timer-sessions', stored);
        if (storedScramblers === null) localStorage.removeItem(SESSION_SCRAMBLERS);
        else localStorage.setItem(SESSION_SCRAMBLERS, storedScramblers);
        throw failure;
      }
      const target = name ?? 'Default';
      const relabel = (solve: Solve): Solve => solve.session === previous ? { ...solve, session: target } : solve;
      if (name === null) affected.forEach(id => deletedSolves.current.add(id));
      queuedWrites.current.forEach((solve, id) => queuedWrites.current.set(id, relabel(solve)));
      const timer = engine.current;
      if (timer?.active) timer.active = relabel(timer.active);
      if (timer?.result) timer.result = name === null && affected.has(timer.result.id) ? null : relabel(timer.result);
      recordChecks.current.forEach((check, id) => {
        if (name === null && affected.has(id)) { clearTimeout(check.timeout); recordChecks.current.delete(id); }
        else { check.solve = relabel(check.solve); check.previous = check.previous.filter(solve => name !== null || !affected.has(solve.id)).map(relabel); }
      });
      if (name === null) affected.forEach(id => failedSaves.current.delete(id));
      updateHistory(historyRef.current.filter(solve => name !== null || !affected.has(solve.id)).map(relabel));
      setReplay(current => current && (name !== null || !affected.has(current.id)) ? relabel(current) : null);
      setAverage(null); setCelebrations([]); setStreaks([]);
      setCreatedSessions(next); sessionRef.current = target; setSession(target);
      const resetScramble = name === null && sessionGenerator(previous) !== 'default';
      sessionScramblers.current = nextScramblers;
      if (resetScramble) { cancelPreparation(); void prepareScramble(); }
      if (pending.current === 0) setStorage(failedSaves.current.size ? 'Some solves not saved - export a backup now' : 'Saved locally');
      return true;
    });
    writes.current = task.then(() => {}, () => {});
    try { return await task; }
    finally { sessionChange.current = false; setChangingSession(false); }
  }
  function finishRetry() {
    if (!retry.current) return;
    sessionRef.current = retry.current.previousSession;
    setRetrying(false);
    retry.current = null;
  }

  function notificationRecords(records: ReturnType<typeof newPersonalBests>) {
    const now = new Date(), date = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    const shown = new Set<string>(dailyRecords.current?.date === date ? dailyRecords.current.records : []);
    try {
      const saved = JSON.parse(localStorage.getItem('timer-pb-daily-records') ?? 'null') as typeof dailyRecords.current;
      if (saved?.date === date && Array.isArray(saved.records)) {
        saved.records.forEach(name => { if (PB_CATEGORIES.some(category => category === name)) shown.add(name); });
      }
    } catch { /* Keep the in-memory daily limit when storage is blocked. */ }
    const eligible = personalBestNotifications(records, shown, pbNotificationsRef.current);
    dailyRecords.current = { date, records: [...shown] };
    try { localStorage.setItem('timer-pb-daily-records', JSON.stringify(dailyRecords.current)); } catch { /* The daily limit still applies until this page is closed. */ }
    return eligible;
  }

  const record = (solve: Solve, notify = true) => {
    if (deletedSolves.current.has(solve.id)) return;
    const copy = structuredClone(solve);
    const previous = historyRef.current, check = recordChecks.current.get(copy.id);
    const settings = readBreakSettings(), reason = notify && !timerBreakRef.current ? breakReason(copy, previous, settings, breakSession.current.startedAt) : null;
    if (reason) {
      const next = { until: Date.now() + settings.minutes * 60000, solveId: copy.id, reason };
      timerBreakRef.current = next; setTimerBreak(next); setBreakNow(Date.now()); setBreakSettings(settings);
      try { localStorage.setItem(BREAK_ACTIVE, JSON.stringify(next)); window.dispatchEvent(new Event(BREAK_CHANGED)); }
      catch { setError('Your break is active, but could not be saved for your next visit.'); }
      cancelPreparation();
      engine.current?.fail('Timer paused for a break.', false);
    }
    if (copy.status !== 'active') updateHistory([copy, ...previous.filter(item => item.id !== copy.id)].sort((a, b) => b.createdAt.localeCompare(a.createdAt)));
    if (copy.status === 'incomplete') setCelebrations(current => current.filter(item => item.solve.id !== copy.id));
    if (!notify) {
      if (check) clearTimeout(check.timeout);
      recordChecks.current.delete(copy.id);
      recordChecks.current.forEach(candidate => { candidate.previous = candidate.previous.map(item => item.id === copy.id ? copy : item); });
      setCelebrations([]);
    } else if (copy.status !== 'active') {
      if (check) check.solve = copy;
      else {
        const timeout = setTimeout(async () => {
          await historyLoading.current;
          const candidate = recordChecks.current.get(copy.id);
          recordChecks.current.delete(copy.id);
          if (!candidate) return;
          const previousRecords = candidate.previous.filter(solve => allSessionsRef.current || solve.session === candidate.solve.session);
          const streak = dailyStreakNotification(previousRecords, candidate.solve);
          if (streak) setStreaks(items => [...items, { id: copy.id, ...streak, solves: dailyStreakSolves(previousRecords, candidate.solve, streak.label) }]);
          const personalBests = newPersonalBests(previousRecords, candidate.solve);
          if (!candidate.previous.some(item => item.id === copy.id && item.status !== 'active')) {
            void writes.current.then(() => {
              if (!failedSaves.current.has(copy.id) && !deletedSolves.current.has(copy.id)) return noteCloudSolve(candidate.solve, personalBests);
              return undefined;
            });
          }
          const records = notificationRecords(personalBests);
          if (records.length) {
            const solves = [candidate.solve, ...previousRecords.filter(item => item.session !== 'Retries' && item.id !== copy.id)
              .sort((a, b) => b.createdAt.localeCompare(a.createdAt))];
            setCelebrations(current => [...current, ...records.map(record => ({
              ...record, id: `${copy.id}-${record.name}`, solve: candidate.solve,
              average: record.name === 'Single' ? null : averageDetails(solves, Number(record.name.slice(2))),
            }))]);
          }
        }, Math.max(0, 501 - (performance.now() - (copy.moves.at(-1)?.hostTime ?? performance.now()))));
        recordChecks.current.set(copy.id, { solve: copy, previous, timeout });
      }
    }
    const attempt = retry.current;
    if (notify && attempt && copy.session === 'Retries' && copy.scramble === attempt.scramble) {
      if (!attempt.id && !previous.some(item => item.id === copy.id)) attempt.id = copy.id;
      if (attempt.id === copy.id && copy.status !== 'active') finishRetry();
    }
    const queued = queuedWrites.current.has(copy.id);
    queuedWrites.current.set(copy.id, copy);
    if (queued) return;
    pending.current++;
    setStorage('Saving locally...');
    writes.current = writes.current.then(async () => {
      const latest = queuedWrites.current.get(copy.id)!;
      queuedWrites.current.delete(copy.id);
      if (deletedSolves.current.has(copy.id)) return;
      await saveSolves([latest]);
      if (deletedSolves.current.has(copy.id)) await deleteSolve(copy.id);
    }).then(() => {
      pending.current--;
      failedSaves.current.delete(copy.id);
      if (pending.current === 0) setStorage(failedSaves.current.size ? 'Some solves not saved - export a backup now' : 'Saved locally');
    }).catch((failure: Error) => {
      console.error('[Timer diagnostics] Solve could not be saved locally', { solveId: copy.id }, failure);
      pending.current--;
      failedSaves.current.add(copy.id);
      setStorage('Not saved - export a backup now');
      setError(`Local storage: ${errorText(failure)}`);
    });
  };

  useEffect(() => {
    mounted.current = true; console.info('[Timer Bluetooth] Initializing Timer', { browser: navigator.userAgent, bluetoothAvailable: !!navigator.bluetooth, secureContext: window.isSecureContext });
    const removeSavedSolve = (event: Event) => {
      const detail = (event as CustomEvent<string | string[]>).detail, ids = new Set(Array.isArray(detail) ? detail : [detail]);
      ids.forEach(id => {
        deletedSolves.current.add(id);
        const check = recordChecks.current.get(id);
        if (check) clearTimeout(check.timeout);
        recordChecks.current.delete(id);
        failedSaves.current.delete(id);
      });
      recordChecks.current.forEach(candidate => { candidate.previous = candidate.previous.filter(solve => !ids.has(solve.id)); });
      updateHistory(historyRef.current.filter(solve => !ids.has(solve.id)));
      setReplay(current => current && ids.has(current.id) ? null : current);
      setAverage(null); setCelebrations([]); setStreaks(current => current.filter(streak => !ids.has(streak.id)));
      if (pending.current === 0) setStorage(failedSaves.current.size ? 'Some solves not saved - export a backup now' : 'Saved locally');
    };
    window.addEventListener('timer-solve-deleted', removeSavedSolve);
    const refreshHistory = () => { void readSolves(100, true).then(async items => {
      items.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      if (items[0]?.summary) { const raw = await readSolve(items[0].id); if (raw) items[0] = raw; }
      if (mounted.current) updateHistory(items);
    }).catch(() => setError('Local history could not be refreshed.')); };
    window.addEventListener('timer-solves-changed', refreshHistory);
    const visibilityChanged = () => console.info('[Timer diagnostics] Page visibility changed', {
      hidden: document.hidden, phase: engine.current?.phase, solveId: engine.current?.active?.id,
      preparing: preparing.current, bufferedEvents: queued.current.length,
    });
    document.addEventListener('visibilitychange', visibilityChanged);
    historyLoading.current = loadCube().then(async model => {
      if (!mounted.current) return;
      engine.current = new TimerEngine(model, record, render);
      engine.current.overTurnPenaltyEnabled = overTurnPenaltyRef.current;
      engine.current.inspectionPenaltyEnabled = inspectionRef.current;
      engine.current.minimumInspection = minimumInspectionRef.current;
      engine.current.canStart = () => !(timerBreakRef.current && timerBreakRef.current.until > Date.now()) && !readTimerBreak();
      setCube(model); console.info('[Timer Bluetooth] Puzzle loaded; connection controls ready');
      let recovered: Solve[] = [];
      try {
        const scope = allSessionsRef.current ? undefined : sessionRef.current;
        recovered = await recoverLocalSolves(model, id => engine.current?.active?.id === id || historyRef.current.some(solve => solve.id === id), true, scope);
        const [latest, names] = await Promise.all([readLatestSolve(), readSessionNames()]);
        if (latest) recovered = [...recovered.filter(solve => solve.id !== latest.id), latest];
        loadedScope.current = { session: scope }; if (mounted.current) setKnownSessions(names);
        if (mounted.current && pending.current === 0) setStorage('Saved locally');
      } catch (failure) {
        if (mounted.current) {
          setStorage('Local history unavailable');
          setError(failure instanceof Error ? failure.message : 'Cannot load local history.');
        }
      }
      if (!mounted.current) return;
      const merged = historyRef.current.length ? new Map(recovered.map(solve => [solve.id, solve])) : undefined;
      if (merged) for (const solve of historyRef.current) merged.set(solve.id, solve);
      recordChecks.current.forEach(check => {
        check.previous = [...new Map([...recovered.filter(solve => solve.id !== check.solve.id && !deletedSolves.current.has(solve.id)),
          ...check.previous].map(solve => [solve.id, solve])).values()];
      });
      updateHistory((merged ? [...merged.values()] : recovered).filter(solve => solve.status !== 'active' && !deletedSolves.current.has(solve.id)).sort((a, b) => b.createdAt.localeCompare(a.createdAt)));
      setHistoryReady(true);
    }).catch((failure: Error) => { console.error('[Timer Bluetooth] Puzzle initialization failed', failure); setError(errorText(failure)); });
    const interval = setInterval(() => {
      if (visible.current && !document.hidden && (engine.current?.phase === 'solving' || engine.current?.phase === 'ready' && (inspectionRef.current || minimumInspectionRef.current > 0))) render();
    }, 30);
    const checks = recordChecks.current;
    const unsubscribe = cubeConnection.onEvent(event => {
      if ((!acceptingMoves.current || cubeConnection.getSnapshot().practicing) && event.type !== 'DISCONNECT') return;
      const connection = cubeConnection.getSnapshot().connection;
      if (connection && engine.current?.phase === 'disconnected') engine.current.connect(connection.deviceName);
      receive(event);
    });
    return () => { mounted.current = false; scrambleAbort.current?.abort(); unsubscribe(); document.removeEventListener('visibilitychange', visibilityChanged); window.removeEventListener('timer-solve-deleted', removeSavedSolve); window.removeEventListener('timer-solves-changed', refreshHistory); clearInterval(interval); checks.forEach(check => clearTimeout(check.timeout)); checks.clear(); };
  }, []);
  useEffect(() => {
    const scope = allSessions ? undefined : selectedSession;
    if (!historyReady || !loadedScope.current || loadedScope.current.session === scope) return;
    let active = true; setChangingSession(true);
    historyLoading.current = writes.current.then(async () => {
      const [items, latest, names] = await Promise.all([readSolveSummaries(scope), readLatestSolve(), readSessionNames()]);
      if (!active || !mounted.current) return;
      const retained = historyRef.current.filter(solve => !deletedSolves.current.has(solve.id) && (scope !== undefined && solve.session !== scope || !solve.summary));
      const failed = historyRef.current.filter(solve => failedSaves.current.has(solve.id));
      const merged = [...new Map([...retained, ...items, ...(latest ? [latest] : []), ...failed].map(solve => [solve.id, solve])).values()];
      recordChecks.current.forEach(check => { check.previous = [...new Map([...merged.filter(solve => solve.id !== check.solve.id), ...check.previous].map(solve => [solve.id, solve])).values()]; });
      loadedScope.current = { session: scope }; setKnownSessions(names);
      updateHistory(merged.filter(solve => solve.status !== 'active').sort((a, b) => b.createdAt.localeCompare(a.createdAt)));
    }).catch(() => { if (active) setError('Local history could not be loaded.'); }).finally(() => { if (active) setChangingSession(false); });
    return () => { active = false; };
  }, [selectedSession, allSessions, historyReady]);

  useEffect(() => {
    const timer = engine.current;
    if (!cube || !timer) return;
    if (trainerActive) {
      if (sharedCube.connection && timer.phase !== 'disconnected') { cancelPreparation(); timer.disconnect(); }
      return;
    }
    if (sharedCube.connection && (timer.phase === 'disconnected' || timer.device !== sharedCube.connection.deviceName)) {
      timer.connect(sharedCube.connection.deviceName);
      setDemo(false);
      if (sharedCube.connection.capabilities?.facelets) void bluetooth.current.refresh().catch((failure: Error) => setError(errorText(failure)));
    } else if (!sharedCube.connection && !demo && timer.phase !== 'disconnected') { cancelPreparation(); timer.disconnect(); }
  }, [cube, trainerActive, sharedCube.connection, demo]);

  useEffect(() => {
    if (!cube || !historyReady) return;
    const url = new URL(address || location.href, location.origin);
    if (!/^\/timer(?:\/(?:index\.html)?)?$/.test(url.pathname)) return;
    let active = true;
    const id = url.searchParams.get('solve');
    if (id) {
      const solve = historyRef.current.find(solve => solve.id === id);
      if (solve) setReplay(solve); else void readSolve(id).then(solve => { if (active) setReplay(solve?.status === 'active' ? null : solve ?? null); }).catch(() => { if (active) setError('This solve could not be loaded.'); });
    }
    const retryId = url.searchParams.get('retry');
    if (retryId) {
      const solve = historyRef.current.find(solve => solve.id === retryId && solve.status !== 'active');
      if (solve) retrySolve(solve); else void readSolve(retryId).then(solve => {
        if (active) { if (solve && solve.status !== 'active') retrySolve(solve); else setError('This solve is no longer saved in Timer.'); }
      }).catch(() => { if (active) setError('This solve could not be loaded.'); });
    }
    return () => { active = false; };
  }, [cube, address, historyReady]);
  useEffect(() => {
    if (!replay?.summary) return;
    let active = true;
    void readSolve(replay.id).then(raw => { if (active) setReplay(raw ?? null); }).catch(() => { if (active) setError('This solve could not be loaded.'); });
    return () => { active = false; };
  }, [replay]);

  async function prepareScramble(recover = false, existingScramble = retry.current?.scramble ?? '') {
    const timer = engine.current;
    const allowed = ['synchronizing', 'scrambling', 'ready', 'finished', ...(recover ? ['recovery', 'recovering'] : [])];
    if (!timer || preparing.current || !allowed.includes(timer.phase)) return;
    const token = ++generation.current, initial = timer.facelets;
    scrambleAbort.current = new AbortController();
    preparing.current = true; setBusy(true); setStatus(recover ? 'Finding moves to return the cube to solved...' : '');
    try {
      let scramble = recover ? '' : existingScramble || await sessionScramble(sessionGenerator(sessionRef.current), Math.random, scrambleAbort.current.signal);
      if (token !== generation.current) return;
      let route: string[];
      do {
        scramble = recover ? '' : retry.current?.scramble ?? scramble;
        route = recover ? initial === SOLVED ? [] : await timer.cube.solution(initial)
          : initial === SOLVED ? movesOf(scramble) : await timer.cube.route(initial, scramble);
        if (token !== generation.current) return;
      } while (!recover && retry.current && retry.current.scramble !== scramble);
      if (timer.facelets !== initial || !allowed.includes(timer.phase)) throw new Error('Cube changed during preparation. Resynchronize and try again.');
      if (recover) timer.prepareRecovery(route);
      else timer.prepare(scramble, route);
      setStatus('');
    } catch (failure) {
      if (token === generation.current) { console.error('[Timer diagnostics] Scramble preparation failed', { phase: timer.phase, initialFacelets: initial, currentFacelets: timer.facelets, bufferedEvents: queued.current.length }, failure); queued.current = []; setStatus(''); finishRetry(); timer.fail('Scramble preparation failed. Read the cube state to retry.', false); setError(failure instanceof Error ? failure.message : 'Scramble generation failed.'); }
    } finally {
      if (token === generation.current) {
        preparing.current = false; setBusy(false); queued.current.splice(0).forEach(({ event, hostTime }) => receive(event, hostTime));
        if (recover && timer.phase === 'finished') void prepareScramble();
      }
    }
  }

  function cancelPreparation() { generation.current++; scrambleAbort.current?.abort(); preparing.current = false; queued.current = []; setBusy(false); setStatus(''); }

  function receive(event: CubeEvent, hostTime = performance.now()) {
    const timer = engine.current; if (!timer || (event.type === 'FACELETS' && (event.source === 'moves' || calibrating.current))) return;
    if (timerBreakRef.current && timerBreakRef.current.until > Date.now() && event.type !== 'DISCONNECT' && event.type !== 'BATTERY') return;
    if (event.type === 'CALIBRATE') {
      cancelPreparation(); finishRetry();
      if (event.stage === 'start') timer.fail('Solve aborted by cube recalibration.', false, 'solve aborted');
      else { timer.synchronize(SOLVED); void prepareScramble(); }
      return;
    }
    const turn = event.type === 'MOVE' ? { move: event.move, hostTime, localTimestamp: event.localTimestamp, cubeTimestamp: event.cubeTimestamp, serial: event.serial } : null;
    try {
      if (preparing.current && (event.type === 'MOVE' || event.type === 'FACELETS')) {
        if (turn) timer.penalizeExtraTurn(turn);
        queued.current.push({ event, hostTime }); return;
      }
      if (turn) {
        timer.session = sessionRef.current.trim() || 'Default';
        timer.turn(turn);
        if (timer.phase === 'finished') void prepareScramble();
        else if (['scrambling', 'recovering'].includes(timer.phase) && timer.recovery.length >= 10) {
          void prepareScramble(timer.phase === 'recovering', timer.scramble);
        }
      } else if (event.type === 'FACELETS') {
        timer.snapshot(event.facelets, event.serial);
        if (timer.phase === 'synchronizing') void prepareScramble(timer.result?.status === 'incomplete');
      } else if (event.type === 'BATTERY') setBattery(event.batteryLevel);
      else if (event.type === 'DISCONNECT') {
        cancelPreparation();
        setBattery(null);
        timer.disconnect();
        finishRetry();
      }
    } catch (failure) {
      console.error('[Timer Bluetooth] Timer rejected a cube event', { event, phase: timer.phase }, failure); timer.fail(failure instanceof Error ? failure.message : 'Invalid cube event.');
    }
    if (timer.phase === 'recovery' && timer.result?.status === 'incomplete' && !resynchronizing.current) void resynchronize();
  }

  function connect() {
    console.info('[Timer Bluetooth] Connect requested', { mac: mac.trim() || null, puzzleReady: !!cube, busy, connecting, connected: !!connected, bluetoothAvailable: !!navigator.bluetooth, secureContext: window.isSecureContext, userActivation: navigator.userActivation?.isActive }); if (!canConnect) { console.warn('[Timer Bluetooth] Connection blocked: check the flags above'); return; }
    setError(''); setConnecting(true); setDemo(false);
    void cubeConnection.connect(mac).then(() => { console.info('[Timer Bluetooth] Timer connected successfully'); setStatus(''); }).catch((failure: Error) => {
      console.error('[Timer Bluetooth] Connection/setup failed', failure); setError(errorText(failure)); setStatus('');
      if (!bluetooth.current.connection) { engine.current?.disconnect(); finishRetry(); }
    }).finally(() => setConnecting(false));
  }

  async function disconnect() {
    cancelPreparation();
    await cubeConnection.disconnect().catch((failure: Error) => setError(errorText(failure)));
    engine.current?.disconnect(); finishRetry(); setDemo(false); setBattery(null);
  }

  async function calibrate() {
    const timer = engine.current; if (!timer || calibrating.current) return; setError('');
    if (bluetooth.current.connection) { await cubeConnection.calibrate().catch((failure: Error) => setError(errorText(failure))); return; }
    cancelPreparation(); const token = generation.current;
    calibrating.current = true; setBusy(true);
    try {
      await bluetooth.current.calibrate();
      if (!mounted.current || token !== generation.current) return;
      timer.synchronize(SOLVED); await prepareScramble();
    }
    catch (failure) { setError(failure instanceof Error ? failure.message : 'Calibration failed.'); }
    finally { calibrating.current = false; if (mounted.current && !preparing.current) setBusy(false); }
  }

  function startDemo() { engine.current?.connect('Simulated 3x3'); setDemo(true); calibrate(); }
  function changePenalty(kind: 'inspection' | 'over-turn-penalty', value: boolean) {
    const [update, field] = kind === 'inspection' ? [setInspection, 'inspectionPenaltyEnabled'] as const : [setOverTurnPenalty, 'overTurnPenaltyEnabled'] as const;
    update(value);
    if (engine.current) engine.current[field] = value;
    try { localStorage.setItem(`timer-${kind}`, String(value)); }
    catch { setError('Penalty preference changed, but this browser could not save the preference.'); }
  }
  function changeMinimumInspection(value: number) {
    if (!Number.isFinite(value) || value < 0 || value > 60) return;
    setMinimumInspection(value); minimumInspectionRef.current = value;
    if (engine.current) engine.current.minimumInspection = value;
    try { localStorage.setItem('timer-minimum-inspection', String(value)); }
    catch { setError('Penalty preference changed, but this browser could not save the preference.'); }
  }
  function changeInspectionReadiness(value: boolean) {
    setInspectionReadiness(value);
    try { localStorage.setItem('timer-inspection-readiness', String(value)); }
    catch { setError('Visual preference changed, but this browser could not save the preference.'); }
  }
  function changeSolve(solve: Solve) {
    if (engine.current?.result?.id === solve.id) engine.current.result = solve;
    record(solve, false);
    setReplay(solve);
    setAverage(null);
  }
  async function removeSolve(solve: Solve) { await writes.current; await deleteSolve(solve.id); }
  function retrySolve(solve: Solve) {
    const timer = engine.current;
    if (!timer || resynchronizing.current) return;
    if (timer.phase === 'solving') { setError('Finish or abort the current solve before retrying.'); return; }
    retry.current = { scramble: simplifyMoves(movesOf(solve.scramble)).join(' '), previousSession: retry.current?.previousSession ?? sessionRef.current };
    sessionRef.current = 'Retries'; setRetrying(true); setReplay(null); setAverage(null); setError('');
    if (timer.phase === 'disconnected') timer.message = 'Connect your cube to retry this scramble.';
    else if (['recovery', 'recovering'].includes(timer.phase)) void resynchronize();
    else void prepareScramble();
  }
  function changeHiddenVisuals(value: HiddenVisuals) { setHiddenVisuals(value); try { localStorage.setItem('timer-hide-distracting-visuals', JSON.stringify(value)); } catch { setError('Visual preference changed, but this browser could not save the preference.'); } }
  function changePbNotifications(name: keyof PbNotifications, mode: PbNotificationMode) {
    const next = { ...pbNotificationsRef.current, [name]: mode };
    setPbNotifications(next); pbNotificationsRef.current = next;
    try { localStorage.setItem(PB_NOTIFICATION_SETTINGS, JSON.stringify(next)); }
    catch { setError('PB notification preference changed, but this browser could not save the preference.'); }
  }

  async function resynchronize() {
    const timer = engine.current; if (!timer || resynchronizing.current) return;
    resynchronizing.current = true;
    console.info('[Timer diagnostics] Requesting resynchronization', { phase: timer.phase, solveId: timer.active?.id ?? timer.result?.id, lastSerial: timer.lastSerial });
    timer.interrupt('Manual resynchronization.');
    timer.phase = 'synchronizing'; timer.message = 'Requesting a fresh physical cube state...'; render();
    try {
      if (demo) { timer.synchronize(timer.facelets); await prepareScramble(timer.result?.status === 'incomplete'); }
      else await bluetooth.current.refresh();
    } catch (failure) {
      finishRetry();
      console.error('[Timer diagnostics] Resynchronization failed', failure);
      timer.fail('Cube state could not be read. Try Read cube state again.', false);
      setError(failure instanceof Error ? failure.message : 'Cube state could not be read.');
    } finally { resynchronizing.current = false; }
  }

  useEffect(() => {
    const refresh = (event?: Event) => {
      if (event?.type === 'storage' && ![BREAK_ACTIVE, BREAK_SETTINGS, null].includes((event as StorageEvent).key)) return;
      const now = Date.now(), previous = timerBreakRef.current;
      if (event) setBreakSettings(readBreakSettings());
      let next = readTimerBreak(now);
      if (!event && previous && previous.until > now) next = previous;
      timerBreakRef.current = next; setTimerBreak(current => current?.until === next?.until && current?.solveId === next?.solveId ? current : next); setBreakNow(now);
      if (next && !previous) {
        cancelPreparation();
        if (engine.current?.active) engine.current.interrupt('Timer paused for a break.');
        engine.current?.fail('Timer paused for a break.', false);
      } else if (previous && !next && engine.current && engine.current.phase !== 'disconnected') {
        cancelPreparation(); void resynchronize();
      }
    };
    const clock = setInterval(() => { if (timerBreakRef.current) refresh(); }, 250);
    window.addEventListener(BREAK_CHANGED, refresh); window.addEventListener('storage', refresh);
    return () => { clearInterval(clock); window.removeEventListener(BREAK_CHANGED, refresh); window.removeEventListener('storage', refresh); };
  }, [demo]);

  async function importBackup(file?: File) {
    if (!file || !cube) return;
    try {
      const { solves, settings } = validateUserBackup(await file.text(), cube);
      if (Object.keys(settings).length && engine.current?.active) throw new Error('Finish or stop your current Timer solve before restoring settings.');
      await writes.current;
      await restoreSettings(settings, () => saveSolves(solves));
      solves.forEach(solve => deletedSolves.current.delete(solve.id));
      recordChecks.current.forEach(check => clearTimeout(check.timeout)); recordChecks.current.clear(); setCelebrations([]);
      updateHistory((await readSolves(100, true)).sort((a, b) => b.createdAt.localeCompare(a.createdAt)));
      setStorage('Saved locally'); setError('');
      if (Object.keys(settings).length) location.reload();
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'Import failed.'); }
  }

  async function exportHistory(format: 'json' | 'csv') {
    if (!cube) return;
    if (format === 'csv') {
      if (exportingCsv.current) return;
      exportingCsv.current = true;
      setCsvExport({ working: true });
    }
    try {
    await writes.current;
    const active = engine.current?.active;
    const solves = historyRef.current.filter(solve => !solve.summary && solve.id !== active?.id);
    if (active && !deletedSolves.current.has(active.id)) solves.unshift({ ...active, moves: active.moves.map(move => ({ ...move })) });
    const settings = format === 'json' ? (JSON.parse(userBackupJSON([])) as { settings?: Record<string, string | null> }).settings : undefined;
    const result = await dataTask({ type: 'export', format, solves, settings }).promise;
    if (!('blob' in result)) throw new Error('The backup could not be generated.');
    const url = URL.createObjectURL(result.blob);
    const link = document.createElement('a');
    link.href = url; link.download = `timer-${new Date().toISOString().slice(0, 10)}.${format}`; link.click();
    if (format === 'csv') {
      if (csvUrl.current) URL.revokeObjectURL(csvUrl.current);
      csvUrl.current = url;
      setCsvExport({ working: false, url, filename: link.download });
    } else setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (failure) {
      const message = failure instanceof Error ? failure.message : 'Export failed.';
      if (format === 'csv') setCsvExport({ working: false, error: message });
      else setError(message);
    } finally { if (format === 'csv') exportingCsv.current = false; }
  }

  const timer = engine.current, solve = timer?.active ?? (timer?.result ? history.find(solve => solve.id === timer.result?.id) ?? null : history.find(solve => solve.status !== 'active')), elapsed = timer?.elapsed(performance.now()) ?? 0;
  const inspecting = (inspection || minimumInspection > 0) && timer?.phase === 'ready', inspectionTime = timer?.inspectionElapsed(performance.now()) ?? 0;
  const readinessDisplay = inspecting && inspectionReadiness;
  const displayedTime = readinessDisplay ? inspectionTime < minimumInspection * 1000 ? 'Keep inspecting' : 'Ready' :
    formatTime(inspecting ? inspectionTime : timer?.active ? elapsed : solve ? solveTime(solve) : elapsed, precision);
  const inspectionStatus = inspection ? inspectionPenalty(inspectionTime) : 0;
  const message = status || timer?.message || 'Loading local puzzle tools...';
  const sessions = useMemo(() => [...new Set([...createdSessions, ...knownSessions, ...history.map(solve => solve.session)])], [createdSessions, knownSessions, history]);
  const sessionHistory = useMemo(() => history.filter(solve => (allSessions || solve.session === selectedSession) && solve.status !== 'active'), [history, selectedSession, allSessions]);
  const filtered = useMemo(() => latestSolves(sessionHistory, solveLimit, solve => Date.parse(solve.createdAt)).reverse(), [sessionHistory, solveLimit]);
  const recordHistory = useMemo(() => sessionHistory.filter(solve => solve.session !== 'Retries'), [sessionHistory]);
  const previousStatistics = useMemo(() => sessionStats(recordHistory.slice(1, 1001)), [recordHistory]);
  const [largeStatistics, setLargeStatistics] = useState<{ history: Solve[]; values: ReturnType<typeof sessionStats> }>();
  const useStatisticsWorker = recordHistory.length >= 50000;
  useEffect(() => {
    if (!useStatisticsWorker) { setLargeStatistics(undefined); return; }
    const task = dataTask({ type: 'session-stats', values: Float64Array.from(recordHistory, solve => solve.status === 'complete' ? solveTime(solve) : Infinity) });
    let active = true;
    void task.promise.then(result => {
      if (active && 'sessionStats' in result) {
        cacheSessionStats(recordHistory, result.sessionStats);
        setLargeStatistics({ history: recordHistory, values: result.sessionStats.statistics });
      }
    }).catch(() => {
      if (active) setLargeStatistics({ history: recordHistory, values: sessionStats(recordHistory) });
    });
    return () => { active = false; task.cancel(); };
  }, [recordHistory, useStatisticsWorker]);
  const localStatistics = useMemo(() => sessionStats(useStatisticsWorker ? [] : recordHistory), [recordHistory, useStatisticsWorker]);
  const statistics = useStatisticsWorker && largeStatistics?.history === recordHistory ? largeStatistics.values : localStatistics;
  const unsortedHistoryRows = useMemo(() => {
    const numbered = numberedSolves(sessionHistory);
    return solveLimit ? numbered.slice(-solveLimit) : numbered;
  }, [sessionHistory, solveLimit]);
  const historyOrder = useMemo(() => {
    const rows = unsortedHistoryRows;
    if (historySort.column === 'number') return undefined;
    const values = new Float64Array(rows.length), missing = new Uint8Array(rows.length), indices = new Uint32Array(rows.length);
    for (let index = 0; index < rows.length; index++) {
      const solve = rows[index].solve, count = historySort.column === 'duration' ? 0 : turns(solve);
      const value = historySort.column === 'fluency' ? fluencyMetrics.get(solve)?.fluency ?? null : historySort.column === 'duration' ? solveTime(solve) : historySort.column === 'turns' ? count : solve.duration > 0 ? count * 1000 / solve.duration : null;
      values[index] = value ?? 0; missing[index] = Number(value === null); indices[index] = index;
    }
    const direction = historySort.direction === 'ascending' ? 1 : -1;
    // Indices retain solve-number order for the existing numeric and null tie-breaks.
    indices.sort((left, right) => {
      if (missing[left] || missing[right]) return missing[left] === missing[right] ? left - right : missing[left] ? 1 : -1;
      return (values[left] - values[right]) * direction || left - right;
    });
    return indices;
  }, [unsortedHistoryRows, historySort, fluencyMetrics]);
  useEffect(() => setHistoryPage(0), [session, allSessions, historySort, solveLimit]);
  const historyCount = unsortedHistoryRows.length, page = Math.min(historyPage, Math.max(0, Math.ceil(historyCount / 100) - 1));
  const visibleHistory = useMemo(() => {
    const start = page * 100, end = Math.min(start + 100, historyCount);
    return Array.from({ length: end - start }, (_, offset) => {
      const index = start + offset;
      return unsortedHistoryRows[historyOrder?.[index] ?? (historySort.direction === 'ascending' ? index : historyCount - index - 1)];
    });
  }, [unsortedHistoryRows, historyOrder, historySort.direction, historyCount, page]);
  const visibleSolves = useMemo(() => visibleHistory.map(row => row.solve), [visibleHistory]);
  const solveMetrics = useSolveMetrics(visibleSolves, { fluency: false });
  const historyTable = useMemo(() => <div className="table-responsive" role="region" aria-label="Scrollable solve history" tabIndex={0}><table className="table align-middle history-table" aria-label="Solve history">
    <thead><tr>{historyColumns.filter(column => showFluency || column.key !== 'fluency').map(column => <th key={column.key} scope="col" aria-sort={historySort.column === column.key ? historySort.direction : undefined}>
      <button className="history-sort" onClick={() => setHistorySort(current => ({
        column: column.key, direction: current.column === column.key && current.direction === 'ascending' ? 'descending' : 'ascending',
      }))}>{column.label}</button>
    </th>)}<th scope="col">Date</th></tr></thead>
    <tbody>{visibleHistory.map(({ solve, number }) => {
      const count = turns(solve), tps = solve.duration > 0 ? count * 1000 / solve.duration : null;
      const time = formatTime(solveTime(solve), precision), rate = tps === null ? '--' : tps.toFixed(2), date = relativeTime(solve.createdAt, historyNow);
      return <tr key={solve.id} className={solveMetrics.get(solve)?.unfinished ? 'solve-unfinished' : undefined}>
      <td><button className="history-cell" aria-label={`Solve ${number}: open replay`} onClick={() => setReplay(solve)}>{number}</button></td>
      <td><button className="history-cell history-time" aria-label={`Solve ${number}: ${time}s, open replay`} onClick={() => setReplay(solve)}>{time}s<SolvePenalty solve={solve} /></button></td>
      <td><button className="history-cell" aria-label={`Solve ${number}: ${count} turns, open replay`} onClick={() => setReplay(solve)}>{count}</button></td>
      <td><button className="history-cell" aria-label={`Solve ${number}: ${rate} TPS, open replay`} onClick={() => setReplay(solve)}>{rate}</button></td>
      {showFluency && <td><button className="history-cell" aria-label={`Solve ${number}: Fluency, open replay`} onClick={() => setReplay(solve)}>{fluencyMetrics.get(solve)?.fluency == null ? '--' : `${fluencyMetrics.get(solve)!.fluency!.toFixed(1)}%`}</button></td>}
      <td><button className="history-cell" aria-label={`Solve ${number}: ${date}, open replay`} onClick={() => setReplay(solve)}><time dateTime={solve.createdAt} title={new Date(solve.createdAt).toLocaleString()}>{date}</time></button></td>
    </tr>; })}</tbody>
  </table></div>, [visibleHistory, historySort, precision, historyNow, showFluency, solveMetrics, fluencyMetrics]);
  const solving = timer?.phase === 'solving';
  const hideTimer = solving && hiddenVisuals.timer, hideCube = solving && hiddenVisuals.cube, hideProgressBar = solving && hiddenVisuals.progressBar;
  const clownPoker = theme === 'clown-poker';
  const visualOptions = hiddenVisualOptions.filter(([key]) => key !== 'marqueeLights' || clownPoker);
  const allVisualsHidden = visualOptions.every(([key]) => hiddenVisuals[key]), someVisualsHidden = visualOptions.some(([key]) => hiddenVisuals[key]);
  const connected = timer && timer.phase !== 'disconnected';
  const canConnect = !!cube && !busy && !connecting && !sharedCube.connecting && !connected && !!navigator.bluetooth && window.isSecureContext;
  const simulate = (move: string) => receive({ type: 'MOVE', timestamp: performance.now(), move, face: 'URFDLB'.indexOf(move[0]), direction: move.endsWith("'") ? 1 : 0, localTimestamp: performance.now(), cubeTimestamp: null });
  return <div className="cuberplus-page">
    <header className="cuberplus-header">
      <Navigation current="timer" />
    </header>
    <main className="container py-4 timer-main">
    <div className="page-heading timer-toolbar">
      <h1 className="route-heading">Timer</h1>
      <div className="page-actions">
        <CubeButton connected={!!connected} open={() => setupDialog.current?.showModal()} />
        <PageOptionsButton open={() => optionsDialog.current?.showModal()} />
      </div>
    </div>
    <CubeSetupDialog dialog={setupDialog} connected={!!connected} connecting={connecting || sharedCube.connecting}
      canConnect={canConnect} mac={mac} changeMac={setMac} battery={sharedCube.battery ?? battery}
      stateBusy={busy || calibrating.current || sharedCube.calibrating} error={error}
      connect={connect} disconnect={() => void disconnect()}
      read={() => { setupDialog.current?.close(); cancelPreparation(); void resynchronize(); }}
      calibrate={() => { setupDialog.current?.close(); void calibrate(); }}>
      <button type="button" hidden={!developerSimulation} className="btn btn-outline-secondary" disabled={!cube || busy || connecting} onClick={() => { setupDialog.current?.close(); startDemo(); }}>Try simulated cube</button>
    </CubeSetupDialog>
    <dialog ref={optionsDialog} className="panel options-dialog" aria-labelledby="options-title">
      <div className="d-flex justify-content-between align-items-center mb-4">
        <h2 id="options-title" className="mb-0">Options</h2>
        <button className="btn-close" aria-label="Close options" onClick={() => optionsDialog.current?.close()} />
      </div>
      <SessionPicker value={session} sessions={sessions} disabled={!historyReady || changingSession || solving || !!retry.current} change={selectSession} create={createSession} manage={manageSession} />
      <details className="mt-3">
        <summary className="timer-option-row inspection-options-summary"><span onClick={event => event.preventDefault()}><InfoTip id="inspection-help">{TOOLTIPS.app.inspection}</InfoTip></span><span className="timer-option-label">Inspection options</span></summary>
        <fieldset className="mt-3 ms-3">
          <legend className="visually-hidden">Inspection settings</legend>
          <label className="form-check"><input type="checkbox" className="form-check-input" aria-describedby="inspection-help" checked={inspection} disabled={solving} onChange={event => changePenalty('inspection', event.target.checked)} /><span className="form-check-label">15-second inspection</span></label>
          <label className="form-check mt-3"><input type="checkbox" className="form-check-input" checked={minimumInspection > 0} disabled={solving} onChange={event => changeMinimumInspection(event.target.checked ? 5 : 0)} />Minimum required inspection</label>
          {minimumInspection > 0 && <label className="d-block mt-2">Minimum inspection (seconds)<input type="number" className="form-control mt-1" min="0.1" max="60" step="0.1" defaultValue={minimumInspection} disabled={solving}
            onChange={event => { if (event.currentTarget.validity.valid && event.currentTarget.valueAsNumber > 0) changeMinimumInspection(event.currentTarget.valueAsNumber); }}
            onBlur={event => { event.currentTarget.value = String(minimumInspection); }} /></label>}
          <label className="form-check mt-3" htmlFor="inspection-readiness"><input id="inspection-readiness" type="checkbox" className="form-check-input" checked={inspectionReadiness} disabled={solving} onChange={event => changeInspectionReadiness(event.target.checked)} />Show inspection readiness instead of timer</label>
        </fieldset>
      </details>
      <div className="timer-option-row mt-3"><input id="over-turn-penalty" type="checkbox" className="form-check-input m-0" aria-describedby="over-turn-penalty-help" checked={overTurnPenalty} onChange={event => changePenalty('over-turn-penalty', event.target.checked)} />
        <InfoTip id="over-turn-penalty-help">{TOOLTIPS.app.overTurnPenalty}</InfoTip><label htmlFor="over-turn-penalty" className="timer-option-label">Extra-turn +2 penalty</label></div>
      <details className="mt-3 pb-notification-options">
        <summary className="timer-option-row inspection-options-summary">
          <span onClick={event => event.preventDefault()}><InfoTip id="pb-notifications-help">{TOOLTIPS.app.pbNotifications}</InfoTip></span>
          <span className="timer-option-label">PB notifications</span>
        </summary>
        <div className="mt-2">
        {PB_CATEGORIES.map(name => <fieldset key={name} className="pb-notification-row" aria-describedby="pb-notifications-help">
          <legend className="visually-hidden">{name}</legend><span aria-hidden="true">{name}</span><div className="btn-group">
            {(['on', 'daily', 'off'] as const).map(mode => <Fragment key={mode}>
              <input id={`pb-${name}-${mode}`} name={`pb-${name}`} className="btn-check" type="radio" value={mode}
                checked={pbNotifications[name] === mode} onChange={() => changePbNotifications(name, mode)} />
              <label className="btn btn-outline-primary" htmlFor={`pb-${name}-${mode}`}>{mode === 'on' ? 'On' : mode === 'daily' ? 'Daily' : 'Off'}</label>
            </Fragment>)}
          </div>
        </fieldset>)}
        </div>
      </details>
      <details className="mt-3">
        <summary className="visuals-summary timer-option-row">
          <input type="checkbox" className="form-check-input m-0" aria-labelledby="hide-visuals-title" aria-describedby="hide-visuals-help" checked={allVisualsHidden} ref={element => { if (element) element.indeterminate = someVisualsHidden && !allVisualsHidden; }} onClick={event => event.stopPropagation()} onChange={event => changeHiddenVisuals({ timer: event.target.checked, cube: event.target.checked, progressBar: event.target.checked, marqueeLights: event.target.checked })} />
          <span onClick={event => event.preventDefault()}><InfoTip id="hide-visuals-help">{TOOLTIPS.app.solvingVisuals}</InfoTip></span>
          <span id="hide-visuals-title" className="timer-option-label">Hide distracting visuals</span>
        </summary>
        <fieldset className="mt-3 ms-3">
          <legend className="visually-hidden">Visuals hidden while solving</legend>
          {visualOptions.map(([key, label]) => <label key={key} className="form-check"><input type="checkbox" className="form-check-input" checked={hiddenVisuals[key]} onChange={event => changeHiddenVisuals({ ...hiddenVisuals, [key]: event.target.checked })} /><span className="form-check-label">{label}</span></label>)}
        </fieldset>
      </details>
      <ReplayHighlightOptions />
      {(error.startsWith('Visual preference changed') || error.startsWith('Penalty preference changed') || error.startsWith('PB notification preference changed')) && <p role="alert" className="text-warning mt-3 mb-0">{error}</p>}
    </dialog>
    {(!navigator.bluetooth || !window.isSecureContext) && <p className="alert alert-info">Bluetooth needs a supported browser and HTTPS or localhost. Try Chrome/Edge on Windows.</p>}
    {error && <div className="alert alert-danger pe-5" role="alert">{error}<NotificationClose label="Dismiss error" onClick={() => setError('')} /></div>}
    {!['Saved locally', 'Saving locally...'].includes(storage) && <p className="text-secondary small mb-3">{storage}</p>}
    {timerBreak && <BreakReminder timerBreak={timerBreak} history={history} drills={breakSettings.drills} remaining={Math.max(0, Math.ceil((timerBreak.until - breakNow) / 1000))} />}
    <section hidden={!!timerBreak} className={`panel timer-panel ${!connected ? 'timer-disconnected ' : ''}${timer?.phase === 'ready' ? 'ready' : ''}`}>
      {clownPoker && <TimerMarquee active={!hiddenVisuals.marqueeLights && (timer?.phase === 'ready' || solving)} />}
      {retry.current && <p className="small text-secondary" role="status">Retry will be saved in Retries, then return to {retry.current.previousSession || 'Default'}.{' '}
        <button className="btn btn-sm btn-outline-secondary" disabled={busy || solving || resynchronizing.current} onClick={() => { finishRetry(); if (timer?.phase === 'disconnected') timer.message = 'Connect your cube to begin.'; else void prepareScramble(); }}>Cancel retry</button></p>}
      <ScrambleInstructions timer={timer} preparing={preparing.current} busy={busy}
        refresh={() => { finishRetry(); void prepareScramble(); }}
        abort={() => { timer?.fail('Solve aborted by user.', true, 'solve aborted'); void prepareScramble(true); }} />
      <div className={`row g-3 align-items-center timer-hero${hideCube ? ' timer-hero--no-cube' : ''}`}><div className={hideCube ? 'col-12' : 'col-lg-7'}>
      {hideTimer ? <div className="solving-indicator" role="status" aria-label="Solving">
        <span>Solving</span><span className="solving-dots" aria-hidden="true"><span>...</span></span>
      </div> : <>
          <div className="timer-display d-flex align-items-center justify-content-center gap-3">
            <div className={`timer-value${readinessDisplay ? ' inspection-readiness' : ''}`} style={{ '--time-length': displayedTime.length } as CSSProperties} role={readinessDisplay ? 'status' : undefined} aria-label={inspecting ? readinessDisplay ? 'Inspection readiness' : 'Inspection time' : 'Solve time'}>{displayedTime}</div>
            {!inspecting && <SolvePenalty solve={solve} />}
          </div>
          <div className="timer-details">
            {inspecting && (!readinessDisplay || !!inspectionStatus) && <p className={`small mb-0 ${inspectionStatus === 'DNF' ? 'text-danger' : 'text-warning'}`} aria-label="Inspection status">Inspection{inspectionStatus ? `: ${inspectionStatus === 'DNF' ? 'DNF' : '+2'}` : minimumInspection > 0 && inspectionTime < minimumInspection * 1000 ? `: inspect at least ${minimumInspection}s to avoid +2` : ''}</p>}
            {message !== 'Connect your cube to begin.' && !(solve?.status === 'incomplete' && message === solve.reason) && !/^(?:Follow the highlighted|Wrong turn\.|Turn .+ once more to complete |Scramble complete\.)/.test(message) && <p className="small mb-0" role="status">{message}</p>}
          </div>
      </>}
      </div>{!hideCube && <div className="col-lg-5">
        {cube && timer && <CubeView cube={cube} facelets={timer.facelets} moves={timer.visualizationMoves} animateSeeks />}
      </div>}</div>
          {!hideProgressBar && cube && solve && <SolveTimeline compact cube={cube} solve={solve} history={history} elapsed={elapsed} precision={precision} open={solve.status === 'active' ? undefined : () => setReplay(history.find(item => item.id === solve.id) ?? solve)} />}
          {cube && solve && solve.status !== 'active' && <div className="timer-feedback"><SolveMistakes cube={cube} solve={solve} history={filtered} brief local /></div>}
          {demo && <div className="demo mt-4">
            <p className="text-warning">Simulated cube - not a physical Bluetooth connection</p>
            <div className="d-flex justify-content-center gap-2 flex-wrap">
              {[...'URFDLB'].flatMap(face => [face, face + "'"]).map(move => <button key={move} className="btn btn-secondary" disabled={busy || !timer || ['synchronizing', 'recovery'].includes(timer.phase)} onClick={() => simulate(move)}>{move}</button>)}
            </div>
            <button className="btn btn-outline-secondary mt-2" disabled={busy || !timer || !['scrambling', 'recovering'].includes(timer.phase)} onClick={() => { if (timer?.nextMove) simulate(timer.nextMove); }}>Perform guided move</button>
            <button className="btn btn-outline-secondary mt-2 ms-2" disabled={busy || !timer || timer.phase !== 'ready'} onClick={() => {
              if (timer?.phase !== 'ready') return;
              const token = generation.current;
              timer.scramble.split(/\s+/).reverse().map(inverse).forEach((move, i) => setTimeout(() => { if (token === generation.current && demo && ['ready', 'solving'].includes(timer.phase)) simulate(move); }, i * 150));
            }}>Simulate solve</button>
          </div>}
    </section>
    <div className="timer-summary mt-4">
    <section className="panel timer-records">
      <div className="table-responsive">
        <table className="table table-sm" aria-label="All-time statistics"><thead><tr><th scope="col">Metric <InfoTip>{TOOLTIPS.app.records}</InfoTip></th><th scope="col">Current</th><th scope="col">Best</th></tr></thead>
          <tbody>{statistics.map((stat, index) => <tr key={stat.name}><th scope="row">{stat.name}</th>
            {(['current', 'best'] as const).map(kind => <td key={kind}>{stat[kind] === null ? '--' :
              <button className="stat-link" aria-label={`View ${kind} ${stat.name}`} onClick={() => stat.name === 'Single'
                ? setReplay((kind === 'best' && stat.best !== 'DNF' ? [...recordHistory].reverse() : recordHistory).find(solve => (solve.status === 'complete' ? solveTime(solve) : 'DNF') === stat[kind]) ?? null)
                : setAverage(averageDetails(recordHistory, Number(stat.name.slice(2)), kind === 'best'))}>{stat[kind] === 'DNF' ? 'DNF' : formatTime(stat[kind], precision)}</button>}
              {kind === 'current' && <MetricTrend current={stat.current} previous={previousStatistics[index].current} />}
            </td>)}
          </tr>)}</tbody>
        </table>
      </div>
    </section>
    {!!filtered.length && <section className="panel timer-recent" aria-labelledby="timer-recent-title"><div className="timer-recent-heading"><h2 id="timer-recent-title">Recent solves</h2></div><div className="recent-times">
      {filtered.slice(0, 5).map(solve => {
        const time = solve.status === 'incomplete' ? 'DNF' : formatTime(solveTime(solve), precision);
        return <button key={solve.id} className="btn btn-outline-secondary" aria-label={`Open recent solve: ${time}${time === 'DNF' ? '' : ' seconds'}`} onClick={() => setReplay(solve)}><span style={{ '--time-length': time.length } as CSSProperties}>{time}</span></button>;
      })}
    </div></section>}
    </div>
    <section className="panel mt-4 timer-history" id="timer-history" aria-labelledby="timer-history-title">
      <div className="d-flex justify-content-between flex-wrap gap-2 mb-3"><div className="d-flex flex-wrap align-items-center gap-2 mw-100">
        <h2 id="timer-history-title" className="h5 mb-0"><label htmlFor="history-session">Session history</label></h2>
        <select id="history-session" className="form-select w-auto mw-100" value={session}
          disabled={!historyReady || changingSession || solving || !!retry.current} onChange={event => selectSession(event.target.value)}>
          {[...new Set(['Default', ...sessions, session])].map(name => <option key={name}>{name}</option>)}
        </select>
        {allSessions && <span className="badge text-bg-secondary">All sessions</span>}
      </div><div className="d-flex gap-2">
        <button className="btn btn-outline-secondary" disabled={csvExport?.working} onClick={() => exportHistory('csv')}><ActionIcon action="download" /><span className="action-label">Export CSV</span></button>
        <button hidden={!developerJsonBackup} className="btn btn-outline-secondary" onClick={() => exportHistory('json')}><ActionIcon action="download" /><span className="action-label">Export JSON</span></button>
        <label hidden={!developerJsonBackup} className={`btn btn-outline-secondary mb-0 ${solving ? 'disabled' : ''}`}><ActionIcon action="upload" /><span className="action-label">Import JSON</span><input type="file" className="visually-hidden" accept=".json,application/json" disabled={solving} onChange={event => { void importBackup(event.target.files?.[0]); event.target.value = ''; }} /></label>
      </div></div>
      {historyTable}
      {!!historyCount && <nav className="history-pagination" aria-label="Solve history pages">
        <button className="btn btn-outline-secondary" disabled={page === 0} onClick={() => setHistoryPage(page - 1)}>Previous</button>
        <span role="status">{page * 100 + 1}–{Math.min((page + 1) * 100, historyCount)} of {historyCount.toLocaleString()} solves</span>
        <button className="btn btn-outline-secondary" disabled={(page + 1) * 100 >= historyCount} onClick={() => setHistoryPage(page + 1)}>Next</button>
      </nav>}
      {!historyCount && <p className="text-secondary">{allSessions ? 'No saved solves yet.' : 'No solves in this session yet.'} Your data stays on this device.</p>}
    </section>
    {csvExport && <ExportNotification {...csvExport} dismiss={() => setCsvExport(undefined)} />}
    {average && <AverageDetails details={average} history={history} precision={precision} view={setReplay} close={() => setAverage(null)} />}
    {streakDetails && <AverageDetails showDate title={`${streakDetails.solves.length}-Day ${streakDetails.label} Streak`} details={{ time: 0, solves: streakDetails.solves.map(solve => ({ solve, trimmed: null })) }}
      history={history} precision={precision} view={setReplay} close={() => setStreakDetails(null)} />}
    {cube && replay && !replay.summary && <Replay key={replay.id} cube={cube} solve={replay} history={history} localHistory precision={precision} change={changeSolve} remove={removeSolve} retry={retrySolve} retryDisabled={solving || resynchronizing.current} close={() => setReplay(null)} />}
    {(!!celebrations.length || !!streaks.length) && <Notifications>
      {streaks.map(streak => <Notification key={streak.id} className="pb-celebration streak-celebration" label="Daily streak"
        dismissLabel="Dismiss daily streak" dismiss={() => setStreaks(current => current.filter(item => item.id !== streak.id))}>
        <button className="pb-open" aria-label={`View ${streak.label} streak solves`} onClick={() => setStreakDetails(streak)}>
          <svg width="52" height="64" viewBox="0 0 64 80" aria-hidden="true" focusable="false">
            <g className="streak-flame">
              <path d="M32 5C39 22 52 25 50 39C55 36 57 30 57 30C64 49 53 72 32 72C10 72 0 52 9 35C9 45 17 46 18 36C19 23 30 19 32 5Z" fill="#ff8647" />
              <path d="M32 28C35 39 44 39 45 49C48 47 49 44 49 44C53 59 45 69 32 69C18 69 13 58 18 48C18 54 24 54 25 47C26 39 31 35 32 28Z" fill="#ffd05c" />
              <path d="M32 48C35 54 40 57 39 62C37 70 25 70 24 62C23 57 29 54 32 48Z" fill="#fff0b5" />
              <g fill="#3c2630"><circle cx="24" cy="51" r="2.5" /><circle cx="40" cy="51" r="2.5" /></g>
              <g fill="#f28573"><ellipse cx="19" cy="56" rx="3" ry="1.5" /><ellipse cx="45" cy="56" rx="3" ry="1.5" /></g>
              <path d="M28 57Q32 62 36 57" fill="none" stroke="#3c2630" strokeWidth="2" strokeLinecap="round" />
            </g>
            <g className="streak-embers" fill="#ffd05c"><circle cx="12" cy="24" r="2" /><circle cx="51" cy="16" r="2" /><circle cx="43" cy="7" r="1.5" /></g>
          </svg>
          <span><strong>Congratulations!</strong>
            <span className="d-block">Daily Streak: {streak.current}</span>
            <span className="d-block">{streak.label} streak</span>
          </span>
        </button>
        <div className="pb-actions"><ShareButton label="Share streak" text={precision => averageText({ time: 0, solves: streak.solves.map(solve => ({ solve, trimmed: null })) }, history, precision, true)} load={() => averageSnapshot({ time: 0, solves: streak.solves.map(solve => ({ solve, trimmed: null })) }, history, true)} /></div>
      </Notification>)}
      {celebrations.map(celebration => <PbNotification key={celebration.id} name={celebration.name} time={formatTime(celebration.time, precision)}
        dismiss={() => setCelebrations(current => current.filter(item => item.id !== celebration.id))}
        open={() => {
        if (celebration.average) setAverage(celebration.average);
        else setReplay(celebration.solve);
      }} share={<ShareButton label="Share PB" text={precision => celebration.average ? averageText(celebration.average, history, precision) : singleText(celebration.solve, precision)} load={() => celebration.average ? averageSnapshot(celebration.average, history) : singleSnapshot(celebration.solve)} />} />)}</Notifications>}
    </main>
    <Footer />
  </div>;
}
export function MetricTrend({ current, previous }: { current: number | 'DNF' | null; previous: number | 'DNF' | null }) {
  if (current === null) return null;
  if (previous === null) return <svg className="metric-trend metric-trend--equal" viewBox="0 0 16 16" role="img" aria-label="No previous average"><path d="M1 6h14v4H1Z" /></svg>;
  const now = current === 'DNF' ? Infinity : recordTime(current), before = previous === 'DNF' ? Infinity : recordTime(previous);
  const direction = now < before ? 'faster' : now > before ? 'slower' : 'equal';
  return <svg className={`metric-trend metric-trend--${direction}`} viewBox="0 0 16 16" role="img" aria-label={`${direction === 'equal' ? 'Equal to' : direction === 'faster' ? 'Faster than' : 'Slower than'} previous`}>
    <path d={direction === 'faster' ? 'M1 3h14L8 13Z' : direction === 'slower' ? 'M1 13h14L8 3Z' : 'M1 6h14v4H1Z'} />
  </svg>;
}
