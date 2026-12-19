import type { Root } from 'react-dom/client';
import type { SmartCubeEvent } from 'smartcube-web-bluetooth';
import type { googleOAuth } from '../../src/cloud/providers';
import type { TimerEngine, Solve } from '../../timer/src/Core/engine';
import type { BlitzRun, BlitzSplit } from '../../src/trainer/blitz';
import type { PracticeAttempt } from '../../src/trainer/practice';
import type { OrientationAttempt } from '../../src/trainer/orientation';
import type { TwistyPlayer } from 'cubing/twisty';

type CubeProbeEvent = Partial<SmartCubeEvent> & Pick<SmartCubeEvent, 'type'>;

declare global {
  type BrowserSolve = Solve;
  type BrowserTwistyPlayer = TwistyPlayer;
  type BrowserReplayPlayer = TwistyPlayer & { replaySamples: number[] };
  type BrowserSceneNode = Awaited<ReturnType<TwistyPlayer['experimentalCurrentThreeJSPuzzleObject']>>;
  interface BrowserPuzzleMaterial {
    color: { getHexString: () => string };
    transparent: boolean;
    depthWrite: boolean;
    polygonOffset: boolean;
    polygonOffsetFactor: number;
  }
  type BrowserPuzzleObject = BrowserSceneNode & {
    pieces: Record<string, (BrowserSceneNode & {
      children: (BrowserSceneNode & { material: BrowserPuzzleMaterial })[];
    })[]>;
  };
  interface TimerTestFiber {
    return?: TimerTestFiber | null;
    memoizedState?: TimerTestHook;
  }
  interface TimerTestHook {
    next?: TimerTestHook;
    memoizedState?: { current?: TimerEngine };
  }
  type BrowserPracticeAttempt = PracticeAttempt;
  type BrowserOrientationAttempt = OrientationAttempt;
  type BrowserBlitzRun = Omit<BlitzRun, 'splits'> & {
    splits: (BlitzSplit & Required<Pick<BlitzSplit, 'recognitionMilliseconds' | 'executionMilliseconds' | 'auf' | 'preAuf' | 'postAuf' | 'crossColor' | 'frontColor'>>)[];
  };
  interface ChartTestFiber {
    stateNode?: { state?: { isComputing?: boolean } };
    return?: ChartTestFiber | null;
    memoizedState?: ChartTestHook;
  }
  interface ChartTestHook {
    next?: ChartTestHook;
    memoizedState?: { current?: {
      canvas: HTMLCanvasElement;
      data: { datasets: { data: (number | { x: number | string; y: number } | null)[] }[]; labels?: (number | string)[] };
      getDatasetMeta: (index: number) => { data: { getCenterPoint: (final: boolean) => { x: number; y: number } }[] };
    } };
  }
  interface HTMLCanvasElement {
    [key: `__reactFiber$${string}`]: ChartTestFiber;
  }
  interface Window {
    analyzerReads: number;
    feedbackRequests: number;
    averageReplay: string | null;
    averageShare: number;
    renderAverage: (original: boolean, showDate: boolean) => void;
    fontDraws: { font: string; loaded: boolean }[];
    fontChart: { canvas: HTMLCanvasElement; destroy: () => void };
    chartDrawnFonts: WeakMap<HTMLCanvasElement, string[]>;
    cubeEvent: (event: CubeProbeEvent) => void;
    testCubeEvent: (event: CubeProbeEvent) => void;
    planEvent: (event: CubeProbeEvent) => void;
    trainerEvent: (event: CubeProbeEvent) => void;
    resetCount: number;
    readCount: number;
    idleCubeCalculations: number;
    restoreCubeProbe: () => void;
    restoreHighlights: () => void;
    progressMove: string;
    trainingMove: (move: string) => void;
    google: { accounts: { oauth2: Awaited<ReturnType<typeof googleOAuth>> } };
    wakeRequests: number;
    sharedResult: ShareData;
    copiedResult: string;
    sharedBlitzText: string;
    connectionMac: string;
    analysisCalls: string[];
    feedbackTicks: number;
    feedbackClock: ReturnType<Window['setInterval']>;
    feedbackRoot: Root;
    switchFeedback: (index: number) => string;
    testTimer: TimerEngine;
    baseline: Solve;
  }
}
