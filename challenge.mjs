import {gameModes} from './modes.mjs';

export function challengeLink(page, mode, ids) {
  if (!Object.hasOwn(gameModes, mode) || !validLineup(ids)) return null;
  const url = new URL(page);
  url.hash = new URLSearchParams({challenge: [mode, ...ids].join(',')});
  return url.href;
}

export function readChallenge(hash) {
  const value = new URLSearchParams(hash.slice(1)).get('challenge');
  if (value === null) return null;
  const [mode, ...ids] = value.length <= 240 ? value.split(',') : [];
  return Object.hasOwn(gameModes, mode) && validLineup(ids) ? {mode, ids} : {invalid: true};
}

function validLineup(ids) {
  return ids.length === 5 && new Set(ids).size === 5 && ids.every(id => /^[\w-]{1,40}$/.test(id));
}

export function celebrateGrade(result) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const burst = document.createElement('span');
  burst.className = 'grade-confetti';
  burst.setAttribute('aria-hidden', 'true');
  for (let i = 0; i < 18; i++) {
    const piece = document.createElement('i');
    const angle = Math.PI * (i / 17);
    const travel = 50 + (i * 37 % 94);
    piece.style.setProperty('--x', Math.round(Math.cos(angle) * travel) + 'px');
    piece.style.setProperty('--y', Math.round(-Math.sin(angle) * travel - 12) + 'px');
    piece.style.setProperty('--spin', (i % 2 ? 260 : -310) + 'deg');
    piece.style.setProperty('--piece', ['#83caff', '#f5ca72', '#f28a93', '#f2edf5'][i % 4]);
    burst.append(piece);
  }
  result.querySelector('.grade-confetti')?.remove();
  result.append(burst);
  setTimeout(() => burst.remove(), 850);
}
