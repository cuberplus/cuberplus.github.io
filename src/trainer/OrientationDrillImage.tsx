import { useState } from 'react';
import { SOLVED } from '../../timer/src/Core/puzzle';
import { locations } from '../../shared/cube/cubeLocations';
import CaseDiagram from '../database/CaseDiagram';

const frontRight = locations.EDGES[8];
const visibleStickers = [4, 13, 22, 31, 40, 49, ...frontRight];
export function OrientationDrillImage() {
  const [facelets] = useState(() => {
    const stickers = [...SOLVED];
    const colors = locations.EDGES[Math.floor(Math.random() * locations.EDGES.length)].map(index => SOLVED[index]);
    if (Math.random() < .5) colors.reverse();
    frontRight.forEach((index, i) => { stickers[index] = colors[i]; });
    return stickers.join('');
  });
  return <span className="trainer-orientation-preview" aria-hidden="true">
    <CaseDiagram category="F2L" id="" algorithm="" facelets={facelets} visibleStickers={visibleStickers} />
  </span>;
}
