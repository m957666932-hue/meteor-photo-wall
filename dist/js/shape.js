// The two vertical intersections of the classic parametric heart at a given x.
// Store these bounds once per fibre as a soft light field. Physical fibres retain
// their complete height, independently of the field's upper and lower boundaries.
import { clamp } from './math.js';

export const HEART_WIDTH = 15.2;
export const HEART_TIP = 2.6;
const RAW_BOTTOM = -17;
const RAW_TOP = 11.923252;

export function resolveShape(search = '') {
  return new URLSearchParams(search).get('shape') === 'curtain' ? 'curtain' : 'heart';
}

export function heartBounds(x, width, ceiling = 15, tip = HEART_TIP) {
  const r = clamp(Math.abs(2 * x / width), 0, 1);
  const c = Math.sqrt(Math.max(0, 1 - r ** (2 / 3)));
  const raw = t => 19 * t - 2 * t * t - 8 * t ** 3 - 8 * t ** 4 + 4;
  const height = (ceiling - tip) / (RAW_TOP - RAW_BOTTOM);
  return { top: tip + (raw(c) - RAW_BOTTOM) * height,
    bottom: tip + (raw(-c) - RAW_BOTTOM) * height };
}
