'use client';

import { useEffect, useRef, useState } from 'react';

export type Device = 'desktop' | 'mobile';

const DESKTOP_WIDTH = 1280;
const MOBILE_WIDTH = 390;

/** Shows the page at a real desktop or phone width, so its own breakpoints apply. */
export default function PreviewFrame({ html, device }: { html: string; device: Device }) {
  const boxRef = useRef<HTMLDivElement | null>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });

  useEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    const observer = new ResizeObserver(([entry]) => {
      setSize({ width: entry.contentRect.width, height: entry.contentRect.height });
    });
    observer.observe(box);
    return () => observer.disconnect();
  }, []);

  const mobile = device === 'mobile';
  const width = mobile ? Math.min(MOBILE_WIDTH, size.width) : Math.max(DESKTOP_WIDTH, size.width);
  const scale = mobile || !size.width ? 1 : size.width / width;

  return (
    <div ref={boxRef} className={`relative h-full w-full overflow-hidden ${mobile ? 'bg-slate-200' : 'bg-white'}`}>
      {size.width > 0 && (
        <iframe
          title={mobile ? 'Voorbeeld op mobiel' : 'Voorbeeld op desktop'}
          srcDoc={html}
          sandbox=""
          className={`absolute top-0 border-none bg-white ${mobile ? 'shadow-xl' : ''}`}
          style={{
            width,
            height: size.height / scale,
            left: mobile ? (size.width - width) / 2 : 0,
            transform: scale === 1 ? undefined : `scale(${scale})`,
            transformOrigin: '0 0',
          }}
        />
      )}
    </div>
  );
}
