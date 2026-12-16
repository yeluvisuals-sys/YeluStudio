// Vloeiing voor penseelstreken met de muis ("touwtje"): het penseel volgt de muis pas
// als die verder dan `radius` weg is, en dan alleen tot op die afstand. Trillingen binnen
// de straal worden zo genegeerd en bochten worden rustig.
export type P2 = [number, number];

export class PulledString {
  private pos: P2 | null = null;
  constructor(private radius: number) {}

  /** Nieuwe muispositie; geeft de nieuwe penseelpositie, of null als het penseel blijft staan. */
  push(p: P2): P2 | null {
    if (!this.pos || this.radius <= 0) {
      this.pos = [p[0], p[1]];
      return this.pos;
    }
    const dx = p[0] - this.pos[0];
    const dy = p[1] - this.pos[1];
    const d = Math.hypot(dx, dy);
    if (d <= this.radius) return null;
    const k = (d - this.radius) / d;
    this.pos = [this.pos[0] + dx * k, this.pos[1] + dy * k];
    return this.pos;
  }

  get current(): P2 | null {
    return this.pos;
  }
}
