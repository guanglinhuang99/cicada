import type { ReactNode } from 'react'
import { faceOf, type Who } from '../core/faces.ts'

const eyes = (y = 12, gap = 3.2) => <><circle cx={12 - gap} cy={y} r="1.15" fill="var(--c)" /><circle cx={12 + gap} cy={y} r="1.15" fill="var(--c)" /></>
const cut = { fill: 'none', stroke: 'var(--c)', strokeWidth: 1.5, strokeLinecap: 'round', strokeLinejoin: 'round' } as const

const LOGOS: ReactNode[] = [
  <><circle cx="6.4" cy="7" r="3" /><circle cx="17.6" cy="7" r="3" /><circle cx="12" cy="13" r="7.6" />{eyes(11.6)}<ellipse cx="12" cy="15.4" rx="2.6" ry="2" fill="var(--c)" /></>,
  <><ellipse cx="8.7" cy="6.5" rx="2.2" ry="5" transform="rotate(-8 8.7 6.5)" /><ellipse cx="15.3" cy="6.5" rx="2.2" ry="5" transform="rotate(8 15.3 6.5)" /><ellipse cx="12" cy="15" rx="7" ry="6.2" />{eyes(14.2)}<path d="M11 17h2l-1 1.200z" fill="var(--c)" stroke="var(--c)" strokeLinejoin="round" /></>,
  <><path d="M4 3.5 9.5 7h5L20 3.5 19.6 12 12 20.5 4.4 12z" strokeWidth="1.5" stroke="currentColor" strokeLinejoin="round" />{eyes(11.4)}<circle cx="12" cy="18.6" r="1.5" fill="var(--c)" /></>,
  <><path d="M5 4.5 8.5 6.500h7L19 4.500V14a7 7 0 0 1-14 0z" strokeWidth="1.5" stroke="currentColor" strokeLinejoin="round" /><circle cx="8.9" cy="11" r="2.7" fill="var(--c)" /><circle cx="15.1" cy="11" r="2.7" fill="var(--c)" /><circle cx="8.9" cy="11" r="1" /><circle cx="15.1" cy="11" r="1" /><path d="m11 14.5 1 1.8 1-1.800z" fill="var(--c)" stroke="var(--c)" strokeLinejoin="round" /></>,
  <><path d="M12 3c4.5 0 6.5 3.5 6.5 9s-2 8.5-6.5 8.500S5.5 17.5 5.5 12 7.5 3 12 3z" /><path d="M12 9.500c1-1.8 4.3-1.5 4.3 1.8 0 4.2-1.8 6.7-4.3 6.700s-4.3-2.5-4.3-6.700c0-3.3 3.3-3.6 4.3-1.800z" fill="var(--c)" /><circle cx="10" cy="11.5" r="1" /><circle cx="14" cy="11.5" r="1" /><path d="M10.8 13.800h2.400L12 15.500z" /></>,
  <><path d="M2.5 12.500c0-3.8 3.2-6 7.5-6 4.5 0 7 2.7 8 5.5.8 0 1.7-.8 1.7-2.3-1.5 0-2.5-.9-2.7-2.2 1.6-.3 2.9.1 3.7 1.2.8-1 1.7-1.3 1.8-1.2.3 1.8-.4 3-1.5 3.5-.2 4.5-3.5 7.5-9 7.5-6 0-9.5-2.3-9.5-6z" /><circle cx="7" cy="11.7" r="1.150" fill="var(--c)" /><path d="M4 15c2 1.5 4.5 1.7 7 .8" {...cut} /></>,
  <><circle cx="12" cy="13" r="7.5" /><path d="M12 5.500c-.5-1.5.3-2.6 1.5-3M12 5.500c-.8-1-2-1.3-3-.9" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />{eyes(11.8)}<path d="m10.2 14.2 1.8-.9 1.8.9-1.8 1.900z" fill="var(--c)" stroke="var(--c)" strokeLinejoin="round" /></>,
  <><circle cx="7.5" cy="7.5" r="3.5" /><circle cx="16.5" cy="7.5" r="3.5" /><ellipse cx="12" cy="13.5" rx="8.5" ry="6.5" /><circle cx="7.5" cy="7.5" r="1.4" fill="var(--c)" /><circle cx="16.5" cy="7.5" r="1.4" fill="var(--c)" /><path d="M7.5 14.500c2.5 2.3 6.5 2.3 9 0" {...cut} /></>,
  <><path d="M12 3.500c5 0 8.5 3.3 8.5 7.3 0 1.2-1 1.7-2 1.700h-13c-1 0-2-.5-2-1.7 0-4 3.5-7.3 8.5-7.300z" /><path d="M8.5 13.500h7l.6 5c.1 1.2-.8 2-2 2H9.900c-1.2 0-2.1-.8-2-2z" /><circle cx="8.5" cy="8.5" r="1.5" fill="var(--c)" /><circle cx="14" cy="7" r="1.3" fill="var(--c)" /><circle cx="16.7" cy="10" r="1" fill="var(--c)" /></>,
  <><rect x="9" y="3" width="6" height="17" rx="3" /><path d="M6 9v3.500c0 1.5 1 2.5 2.5 2.500H10M18 7v3.500c0 1.5-1 2.5-2.5 2.500H14" fill="none" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" /><path d="M12 6v1.500M12 10.500V12M12 15v1.5" {...cut} /></>,
  <><path d="M12 2.500c3.5 2.5 4.5 6 4.5 9.500l2.5 3v3.500l-4-1.500H9l-4 1.500V15l2.5-3c0-3.5 1-7 4.5-9.500z" /><circle cx="12" cy="9.5" r="2" fill="var(--c)" /><path d="M10.3 18.500h3.400L12 22z" /></>,
  <><circle cx="12" cy="12" r="6.5" /><path d="M5.5 15.300C3.3 17 2.2 18.5 2.7 19.200c.9 1.3 5.8-.7 10.9-4.400s8.5-7.8 7.6-9.100c-.5-.7-2.3-.4-4.7.7" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" /><circle cx="10" cy="10" r="1.3" fill="var(--c)" /><circle cx="14" cy="8.5" r=".8" fill="var(--c)" /></>,
  <><path d="M7 19a4.5 4.5 0 0 1-.7-8.950A6 6 0 0 1 17.7 9.5 4.8 4.8 0 0 1 17 19z" />{eyes(13.5, 2.6)}<path d="M10.9 15.500c.7.7 1.5.7 2.2 0" {...cut} strokeWidth="1.3" /></>,
  <><path d="M20 4c.5 9-3 15-9.5 15-3.5 0-6-2.5-6-6C4.5 7.5 11 4 20 4z" /><path d="M4 20.500c2-4.5 5.5-8 10.5-10.5" {...cut} /></>,
  <><path d="M12 3c4.2 0 7 3 7 7.200V20.500l-2.7-1.8-2.1 1.8-2.2-1.8-2.2 1.8-2.1-1.800L5 20.500V10.200C5 6 7.8 3 12 3z" />{eyes(10.5, 2.7)}<ellipse cx="12" cy="14" rx="1.3" ry="1.6" fill="var(--c)" /></>,
  <><path d="M12 3c4 0 6.5 2.8 6.5 6.5 0 2-.6 3.2-1.5 4.200H7c-.9-1-1.5-2.2-1.5-4.200C5.5 5.8 8 3 12 3z" /><path d="M7.5 13c0 3-1.2 4.5-3 5M10.5 13.500c0 3.5-.5 5-1.8 6.500M13.5 13.500c0 3.5.5 5 1.8 6.500M16.5 13c0 3 1.2 4.5 3 5" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />{eyes(8.8, 2.4)}</>,
]

export const Face = ({ id, who, tone = '' }: { id: string; who: Who; tone?: string }) => <span className={`face ${tone}`} aria-hidden="true"><svg viewBox="0 0 24 24" fill="currentColor">{LOGOS[faceOf(id, who, LOGOS.length)]}</svg></span>
