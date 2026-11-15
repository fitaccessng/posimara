import { useRef } from 'react';
import './glare-hover.css';

// Adapted from React Bits Glare Hover: https://reactbits.dev/animations/glare-hover
export default function GlareHover({ children, className = '' }) {
  const elementRef = useRef(null);

  function updateGlare(event) {
    const element = elementRef.current;
    if (!element) return;
    const bounds = element.getBoundingClientRect();
    const x = ((event.clientX - bounds.left) / bounds.width) * 100;
    const y = ((event.clientY - bounds.top) / bounds.height) * 100;
    element.style.setProperty('--glare-x', `${x}%`);
    element.style.setProperty('--glare-y', `${y}%`);
  }

  return (
    <span ref={elementRef} className={`glare-hover ${className}`} onPointerEnter={updateGlare} onPointerMove={updateGlare}>
      {children}
      <span className="glare-hover__streak" aria-hidden="true" />
    </span>
  );
}
