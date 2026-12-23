import { useId } from 'react';
import type { Rotation, RotationAxis } from './algorithmOperations';

const faces = {
  x: { transform: 'matrix(.27 -.15 0 .31 48 48)', color: '#dc5d5d', side: 'right' },
  y: { transform: 'matrix(.27 .15 -.27 .15 48 18)', color: '#f5d547', side: 'top' },
  z: { transform: 'matrix(.27 .15 0 .31 21 33)', color: '#3aa572', side: 'front' },
};
const orbits = {
  x: { transform: 'matrix(.27 -.15 0 .31 34.5 40)', end: 225, front: '-200,-200 300,-200 -200,300' },
  y: { transform: 'matrix(.27 .15 -.27 .15 48 33)', end: 45, front: '300,300 300,-200 -200,300' },
  z: { transform: 'matrix(.27 .15 0 .31 34.5 25)', end: 315, front: '-200,-200 300,-200 300,300' },
};
export function rotationHelp(rotation: Rotation): string {
  const view = faces[rotation[0] as RotationAxis].side;
  const turn = rotation.endsWith('2') ? 'a half turn' : rotation.endsWith("'") ? 'a counterclockwise quarter turn' : 'a clockwise quarter turn';
  return `Reorient Setup and Moves by ${rotation}: ${turn} viewed from the cube's ${view} face. This rewrites all move directions in both boxes.`;
}
export default function CubeRotationImage({ rotation }: { rotation: Rotation }) {
  const id = useId(), axis = rotation[0] as RotationAxis;
  const orbit = orbits[axis], direction = rotation.endsWith("'") ? -1 : 1;
  const end = orbit.end * Math.PI / 180, start = end - direction * (rotation.endsWith('2') ? Math.PI : Math.PI * 1.5);
  const point = (angle: number) => `${50 + 115 * Math.cos(angle)} ${50 + 115 * Math.sin(angle)}`;
  const arc = `M${point(start)} A115 115 0 ${rotation.endsWith('2') ? 0 : 1} ${direction > 0 ? 1 : 0} ${point(end)}`;
  const ribbon = <>
    <path d={arc} fill="none" stroke="#172231" strokeWidth="30" strokeLinecap="butt" />
    <path d={arc} fill="none" stroke="currentColor" strokeWidth="22" strokeLinecap="butt" markerEnd={`url(#${id}-head)`} />
  </>;
  return <svg className="explorer-rotation-image" viewBox="0 0 96 96" role="img" aria-label={`${rotation} cube rotation`}>
    <defs>
      <marker id={`${id}-head`} markerWidth="82" markerHeight="82" refX="20" refY="41" orient="auto" markerUnits="userSpaceOnUse" overflow="visible">
        <path d="M3 3 79 41 3 79 20 41Z" fill="currentColor" stroke="#172231" strokeWidth="5" strokeLinejoin="round" />
      </marker>
      <clipPath id={`${id}-front`}><polygon points={orbit.front} /></clipPath>
    </defs>
    <g transform={orbit.transform} className="explorer-rotation-ribbon">{ribbon}</g>
    {(['y', 'z', 'x'] as const).map(face => <g key={face} transform={faces[face].transform}>
      <rect width="100" height="100" fill={faces[face].color} stroke="#243c35" strokeWidth="5" />
      <path d="M33 0v100M67 0v100M0 33h100M0 67h100" fill="none" stroke="#243c35" strokeWidth="4" />
    </g>)}
    <g transform={orbit.transform} clipPath={`url(#${id}-front)`} className="explorer-rotation-ribbon">{ribbon}</g>
  </svg>;
}
