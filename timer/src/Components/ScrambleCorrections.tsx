import { useLayoutEffect, useRef } from 'react';

export function scrambleBounds(frame: HTMLElement) {
  const boxes = Array.from(frame.querySelectorAll<HTMLElement>('.move:not(.correction)'), node => {
    const box = node.getBoundingClientRect(), style = getComputedStyle(node);
    return { left: box.left - parseFloat(style.marginLeft), right: box.right + parseFloat(style.marginRight) };
  });
  return boxes.length ? { left: Math.min(...boxes.map(box => box.left)), right: Math.max(...boxes.map(box => box.right)) } : null;
}

export function ScrambleCorrections({ moves, progress }: { moves: readonly { move: string; partial: boolean }[]; progress: number }) {
  const group = useRef<HTMLSpanElement>(null);
  const reservedRows = useRef(0);
  const sequence = moves.map(({ move, partial }) => `${move}:${partial}`).join(' ');
  useLayoutEffect(() => {
    const element = group.current, frame = element?.parentElement;
    if (!element || !frame) return;
    const position = () => {
      const pending = frame.querySelector<HTMLElement>('.move:not(.done):not(.correction)');
      const anchor = pending ?? Array.from(frame.querySelectorAll<HTMLElement>('.move:not(.correction)')).at(-1);
      const area = scrambleBounds(frame);
      if (!anchor || !frame.clientWidth || !area) return;
      const bounds = frame.getBoundingClientRect(), target = anchor.getBoundingClientRect();
      const style = getComputedStyle(frame), lineHeight = parseFloat(style.lineHeight);
      const placements = Array.from(element.children, child => {
        const node = child as HTMLElement, margins = getComputedStyle(node);
        return { node, width: node.getBoundingClientRect().width + parseFloat(margins.marginLeft) + parseFloat(margins.marginRight), x: 0, y: 0 };
      });
      const overhang = Math.max(0, Math.max(...placements.map(placement => placement.width)) - (area.right - area.left)) / 2;
      const left = area.left - bounds.left - overhang, right = area.right - bounds.left + overhang;
      let x = pending ? target.left - bounds.left - parseFloat(getComputedStyle(anchor).marginLeft) : right;
      let y = target.top - bounds.top - parseFloat(style.paddingTop);
      for (const placement of [...placements].reverse()) {
        if (x - placement.width < left - .1) { x = right; y -= lineHeight; }
        x -= placement.width;
        placement.x = x; placement.y = y;
      }
      // Completed moves retain their space; only overflow above the first line adds a row.
      reservedRows.current = Math.max(reservedRows.current, Math.ceil(Math.max(0, -y - .1) / lineHeight));
      const padding = reservedRows.current * lineHeight;
      frame.style.paddingTop = `${padding}px`;
      for (const placement of placements) {
        placement.node.style.left = `${placement.x}px`;
        placement.node.style.top = `${placement.y + padding}px`;
      }
    };
    position();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(position);
    observer?.observe(frame);
    return () => { observer?.disconnect(); frame.style.removeProperty('padding-top'); };
  }, [sequence, progress]);
  return <span ref={group} className="scramble-corrections" role="group" aria-label="Correction moves">
    {moves.map(({ move, partial }, i) => <span key={i} className={`move correction${partial ? ' partial' : ''}${i === 0 ? ' current' : ''}`}>{move}</span>)}
  </span>;
}
