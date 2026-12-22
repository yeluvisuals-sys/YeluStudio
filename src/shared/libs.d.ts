declare module 'hyphen/nl';
declare module 'hyphen/en';
declare module 'hyphen/fr';
declare module 'hyphen/de';
declare module 'nspell' {
  interface Spell {
    correct(word: string): boolean;
    suggest(word: string): string[];
    add(word: string): Spell;
  }
  export default function nspell(d: { aff: string; dic: string }): Spell;
}
declare module '*?url' {
  const url: string;
  export default url;
}
declare module 'paper/dist/paper-core';
