import { memo, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';

export const TimerMarquee = memo(function TimerMarquee({ active }: { active: boolean }) {
  const frame = useRef<HTMLDivElement>(null);
  const [dimensions, setDimensions] = useState({ horizontal: 32, vertical: 16 });
  useLayoutEffect(() => {
    const element = frame.current;
    if (!element || typeof ResizeObserver === 'undefined') return;
    const resize = () => {
      const horizontal = Math.max(2, Math.round((element.clientWidth - 4 - 7) / 13) + 1);
      const vertical = Math.max(2, Math.round((element.clientHeight - 4 - 7) / 13) + 1);
      setDimensions(previous => previous.horizontal === horizontal && previous.vertical === vertical ? previous : { horizontal, vertical });
    };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const { horizontal, vertical } = dimensions;
  const edges = [['top', horizontal], ['right', vertical], ['bottom', horizontal], ['left', vertical]] as const;
  const count = 2 * (horizontal + vertical), chases = Math.max(1, Math.round(count / 8));
  let offset = 0;
  return <div ref={frame} className={`timer-marquee${active ? ' timer-marquee--on' : ''}`} aria-hidden="true">
    {edges.map(([edge, bulbs]) => {
      const start = offset;
      offset += bulbs;
      return <div key={edge} className={`timer-marquee-edge timer-marquee-edge--${edge}`}>
        {Array.from({ length: bulbs }, (_, index) =>
          <span key={index} className="timer-marquee-bulb" style={{ '--marquee-step': (start + index) * chases / count - chases } as CSSProperties} />)}
      </div>;
    })}
  </div>;
});
