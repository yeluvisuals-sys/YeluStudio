// Klonen: waar de bronpixel van een doelpixel ligt, met schalen, draaien, spiegelen of in perspectief.
import { applyH, invertH, mulH, squareToQuad, type Pt } from './homography';

export type CloneSample = 'layer' | 'below' | 'all';

export interface CloneSpec {
  /** gekozen bronpunt en de plek waar dat punt terechtkomt, in documentpixels */
  src: Pt;
  dst: Pt;
  /** 1 = even groot, 2 = de kopie is dubbel zo groot */
  scale: number;
  /** graden: de kopie draait met de klok mee */
  angle: number;
  flipX: boolean;
  flipY: boolean;
  /** klonen binnen dit vlak (vier hoeken); schaal en hoek volgen dan uit het perspectief */
  quad?: Pt[] | null;
}

/** 3 × 3 matrix (rij per rij) van doelpixel naar bronpixel, of null als het vlak platgedrukt is. */
export function cloneMatrix(c: CloneSpec): number[] | null {
  if (c.quad) {
    const H = squareToQuad(c.quad);
    if (!H) return null;
    const I = invertH(H);
    const s = applyH(I, c.src), d = applyH(I, c.dst);
    return mulH(mulH(H, [1, 0, s[0] - d[0], 0, 1, s[1] - d[1], 0, 0, 1]), I);
  }
  const a = (c.angle * Math.PI) / 180, k = 1 / Math.max(0.01, c.scale);
  const co = Math.cos(a) * k, si = Math.sin(a) * k;
  // terugdraaien, terugschalen en dan spiegelen
  const fx = c.flipX ? -1 : 1, fy = c.flipY ? -1 : 1;
  const m = [co * fx, si * fx, -si * fy, co * fy];
  return [m[0], m[1], c.src[0] - m[0] * c.dst[0] - m[1] * c.dst[1], m[2], m[3], c.src[1] - m[2] * c.dst[0] - m[3] * c.dst[1], 0, 0, 1];
}

/** De verschuiving als de afbeelding alleen verschuift, anders null. */
export function pureShift(c: CloneSpec): Pt | null {
  return !c.quad && c.scale === 1 && c.angle % 360 === 0 && !c.flipX && !c.flipY ? [c.src[0] - c.dst[0], c.src[1] - c.dst[1]] : null;
}
