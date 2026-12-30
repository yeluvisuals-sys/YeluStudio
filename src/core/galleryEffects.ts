// De effecten van de filtergalerie: naam, map, instellingen en welke kleuren ze gebruiken.
// Gemaakt uit de lijst van photocraft-algo; de volgorde van keuzes is die van de beeldmotor.

/** sleutel, naam, Engelse naam, en: [min, max, standaard], een lijst keuzes of 'bool' */
export type GalleryParam = [string, string, string, number[] | string[] | 'bool'];
export interface GalleryDef {
  id: string;
  nl: string;
  en: string;
  group: string;
  params: GalleryParam[];
  /** f = voorgrondkleur, b = achtergrondkleur, g = gloedkleur */
  colors: string;
}

const G = (id: string, nl: string, en: string, group: string, colors: string, ...params: GalleryParam[]): GalleryDef => ({ id, nl, en, group, colors, params });

export const GALLERY: GalleryDef[] = [
  G('coloredPencil', 'Kleurpotlood', 'Colored Pencil', 'Artistiek', 'fb', ['pencilWidth', 'Potlooddikte', 'Pencil Width', [1, 24, 4]], ['strokePressure', 'Druk', 'Stroke Pressure', [0, 15, 8]], ['paperBrightness', 'Helderheid papier', 'Paper Brightness', [0, 50, 25]]),
  G('cutout', 'Knipsel', 'Cutout', 'Artistiek', '', ['numberOfLevels', 'Aantal niveaus', 'Number Of Levels', [2, 8, 4]], ['edgeSimplicity', 'Eenvoud randen', 'Edge Simplicity', [0, 10, 4]], ['edgeFidelity', 'Nauwkeurigheid randen', 'Edge Fidelity', [1, 3, 2]]),
  G('dryBrush', 'Droog penseel', 'Dry Brush', 'Artistiek', '', ['brushSize', 'Penseelgrootte', 'Brush Size', [0, 10, 2]], ['brushDetail', 'Penseeldetail', 'Brush Detail', [0, 10, 8]], ['texture', 'Structuur', 'Texture', [1, 3, 1]]),
  G('filmGrain', 'Filmkorrel', 'Film Grain', 'Artistiek', '', ['grain', 'Korrel', 'Grain', [0, 20, 4]], ['highlightArea', 'Gebied hooglichten', 'Highlight Area', [0, 20, 0]], ['intensity', 'Intensiteit', 'Intensity', [0, 10, 10]]),
  G('fresco', 'Fresco', 'Fresco', 'Artistiek', '', ['brushSize', 'Penseelgrootte', 'Brush Size', [0, 10, 2]], ['brushDetail', 'Penseeldetail', 'Brush Detail', [0, 10, 8]], ['texture', 'Structuur', 'Texture', [1, 3, 1]]),
  G('neonGlow', 'Neongloed', 'Neon Glow', 'Artistiek', 'fbg', ['glowSize', 'Grootte gloed', 'Glow Size', [-24, 24, 5]], ['glowBrightness', 'Helderheid gloed', 'Glow Brightness', [0, 50, 15]]),
  G('paintDaubs', 'Verfklodders', 'Paint Daubs', 'Artistiek', '', ['brushSize', 'Penseelgrootte', 'Brush Size', [1, 50, 8]], ['sharpness', 'Scherpte', 'Sharpness', [0, 40, 7]], ['brushType', 'Soort penseel', 'Brush Type', ['Eenvoudig', 'Licht ruw', 'Donker ruw', 'Breed scherp', 'Breed wazig', 'Schittering']]),
  G('paletteKnife', 'Paletmes', 'Palette Knife', 'Artistiek', '', ['strokeSize', 'Streekgrootte', 'Stroke Size', [1, 50, 25]], ['strokeDetail', 'Streekdetail', 'Stroke Detail', [1, 3, 3]], ['softness', 'Zachtheid', 'Softness', [0, 10, 0]]),
  G('plasticWrap', 'Plasticfolie', 'Plastic Wrap', 'Artistiek', '', ['highlightStrength', 'Sterkte hooglichten', 'Highlight Strength', [0, 20, 15]], ['detail', 'Detail', 'Detail', [1, 15, 9]], ['smoothness', 'Gladheid', 'Smoothness', [1, 15, 7]]),
  G('posterEdges', 'Posterranden', 'Poster Edges', 'Artistiek', '', ['edgeThickness', 'Randdikte', 'Edge Thickness', [0, 10, 2]], ['edgeIntensity', 'Randsterkte', 'Edge Intensity', [0, 10, 1]], ['posterization', 'Aantal tinten', 'Posterization', [0, 6, 2]]),
  G('roughPastels', 'Ruw pastel', 'Rough Pastels', 'Artistiek', '', ['strokeLength', 'Streeklengte', 'Stroke Length', [0, 40, 6]], ['strokeDetail', 'Streekdetail', 'Stroke Detail', [1, 20, 4]], ['texture', 'Structuur', 'Texture', ['Canvas', 'Baksteen', 'Jute', 'Zandsteen']], ['scaling', 'Schaal', 'Scaling', [50, 200, 100]], ['relief', 'Reliëf', 'Relief', [0, 50, 20]], ['light', 'Licht van', 'Light', ['Onder', 'Linksonder', 'Links', 'Linksboven', 'Boven', 'Rechtsboven', 'Rechts', 'Rechtsonder']], ['invert', 'Omkeren', 'Invert', 'bool']),
  G('smudgeStick', 'Doezelaar', 'Smudge Stick', 'Artistiek', '', ['strokeLength', 'Streeklengte', 'Stroke Length', [0, 10, 2]], ['highlightArea', 'Gebied hooglichten', 'Highlight Area', [0, 20, 0]], ['intensity', 'Intensiteit', 'Intensity', [0, 10, 10]]),
  G('sponge', 'Spons', 'Sponge', 'Artistiek', '', ['brushSize', 'Penseelgrootte', 'Brush Size', [0, 10, 2]], ['definition', 'Definitie', 'Definition', [0, 25, 12]], ['smoothness', 'Gladheid', 'Smoothness', [1, 15, 5]]),
  G('underpainting', 'Onderschildering', 'Underpainting', 'Artistiek', '', ['brushSize', 'Penseelgrootte', 'Brush Size', [0, 40, 6]], ['textureCoverage', 'Bedekking structuur', 'Texture Coverage', [0, 40, 16]], ['texture', 'Structuur', 'Texture', ['Canvas', 'Baksteen', 'Jute', 'Zandsteen']], ['scaling', 'Schaal', 'Scaling', [50, 200, 100]], ['relief', 'Reliëf', 'Relief', [0, 50, 4]], ['light', 'Licht van', 'Light', ['Boven', 'Rechtsboven', 'Rechts', 'Rechtsonder', 'Onder', 'Linksonder', 'Links', 'Linksboven']], ['invert', 'Omkeren', 'Invert', 'bool']),
  G('watercolor', 'Waterverf', 'Watercolor', 'Artistiek', '', ['brushDetail', 'Penseeldetail', 'Brush Detail', [1, 14, 9]], ['shadowIntensity', 'Sterkte schaduw', 'Shadow Intensity', [0, 10, 1]], ['texture', 'Structuur', 'Texture', [1, 3, 1]]),
  G('accentedEdges', 'Geaccentueerde randen', 'Accented Edges', 'Penseelstreken', '', ['edgeWidth', 'Randbreedte', 'Edge Width', [1, 14, 2]], ['edgeBrightness', 'Helderheid randen', 'Edge Brightness', [0, 50, 38]], ['smoothness', 'Gladheid', 'Smoothness', [1, 15, 5]]),
  G('angledStrokes', 'Schuine streken', 'Angled Strokes', 'Penseelstreken', '', ['directionBalance', 'Balans richting', 'Direction Balance', [0, 100, 50]], ['strokeLength', 'Streeklengte', 'Stroke Length', [3, 50, 15]], ['sharpness', 'Scherpte', 'Sharpness', [0, 10, 3]]),
  G('crosshatch', 'Kruisarcering', 'Crosshatch', 'Penseelstreken', '', ['strokeLength', 'Streeklengte', 'Stroke Length', [3, 50, 9]], ['sharpness', 'Scherpte', 'Sharpness', [0, 20, 6]], ['strength', 'Sterkte', 'Strength', [1, 3, 1]]),
  G('darkStrokes', 'Donkere streken', 'Dark Strokes', 'Penseelstreken', '', ['balance', 'Balans', 'Balance', [0, 10, 5]], ['blackIntensity', 'Sterkte zwart', 'Black Intensity', [0, 10, 6]], ['whiteIntensity', 'Sterkte wit', 'White Intensity', [0, 10, 2]]),
  G('inkOutlines', 'Inktomlijning', 'Ink Outlines', 'Penseelstreken', '', ['strokeLength', 'Streeklengte', 'Stroke Length', [1, 50, 4]], ['darkIntensity', 'Sterkte donker', 'Dark Intensity', [0, 50, 20]], ['lightIntensity', 'Sterkte licht', 'Light Intensity', [0, 50, 10]]),
  G('spatter', 'Spetters', 'Spatter', 'Penseelstreken', '', ['sprayRadius', 'Spuitstraal', 'Spray Radius', [0, 25, 10]], ['smoothness', 'Gladheid', 'Smoothness', [1, 15, 5]]),
  G('sprayedStrokes', 'Gespoten streken', 'Sprayed Strokes', 'Penseelstreken', '', ['strokeLength', 'Streeklengte', 'Stroke Length', [0, 20, 12]], ['sprayRadius', 'Spuitstraal', 'Spray Radius', [0, 25, 7]], ['strokeDirection', 'Streekrichting', 'Stroke Direction', ['Schuin rechts', 'Horizontaal', 'Schuin links', 'Verticaal']]),
  G('sumiE', 'Sumi-e', 'Sumi-e', 'Penseelstreken', '', ['strokeWidth', 'Streekbreedte', 'Stroke Width', [3, 15, 10]], ['strokePressure', 'Druk', 'Stroke Pressure', [0, 15, 2]], ['contrast', 'Contrast', 'Contrast', [0, 40, 16]]),
  G('diffuseGlow', 'Diffuse gloed', 'Diffuse Glow', 'Vervormen', 'b', ['graininess', 'Korreligheid', 'Graininess', [0, 10, 6]], ['glowAmount', 'Hoeveelheid gloed', 'Glow Amount', [0, 20, 10]], ['clearAmount', 'Hoeveelheid helder', 'Clear Amount', [0, 20, 15]]),
  G('glass', 'Glas', 'Glass', 'Vervormen', '', ['distortion', 'Vervorming', 'Distortion', [0, 20, 5]], ['smoothness', 'Gladheid', 'Smoothness', [1, 15, 3]], ['texture', 'Structuur', 'Texture', ['Matglas', 'Blokken', 'Canvas', 'Kleine lens']], ['scaling', 'Schaal', 'Scaling', [50, 200, 100]], ['invert', 'Omkeren', 'Invert', 'bool']),
  G('oceanRipple', 'Oceaanrimpel', 'Ocean Ripple', 'Vervormen', '', ['rippleSize', 'Rimpelgrootte', 'Ripple Size', [1, 15, 9]], ['rippleMagnitude', 'Rimpelsterkte', 'Ripple Magnitude', [0, 20, 9]]),
  G('basRelief', 'Bas-reliëf', 'Bas Relief', 'Schets', 'fb', ['detail', 'Detail', 'Detail', [1, 15, 13]], ['smoothness', 'Gladheid', 'Smoothness', [1, 15, 3]], ['light', 'Licht van', 'Light', ['Onder', 'Linksonder', 'Links', 'Linksboven', 'Boven', 'Rechtsboven', 'Rechts', 'Rechtsonder']]),
  G('chalkCharcoal', 'Krijt en houtskool', 'Chalk & Charcoal', 'Schets', 'fb', ['charcoalArea', 'Gebied houtskool', 'Charcoal Area', [0, 20, 6]], ['chalkArea', 'Gebied krijt', 'Chalk Area', [0, 20, 6]], ['strokePressure', 'Druk', 'Stroke Pressure', [0, 5, 1]]),
  G('charcoal', 'Houtskool', 'Charcoal', 'Schets', 'fb', ['charcoalThickness', 'Dikte houtskool', 'Charcoal Thickness', [1, 7, 1]], ['detail', 'Detail', 'Detail', [0, 5, 5]], ['lightDarkBalance', 'Balans licht/donker', 'Light Dark Balance', [0, 100, 50]]),
  G('chrome', 'Chroom', 'Chrome', 'Schets', '', ['detail', 'Detail', 'Detail', [0, 10, 4]], ['smoothness', 'Gladheid', 'Smoothness', [0, 10, 7]]),
  G('conteCrayon', 'Contékrijt', 'Conté Crayon', 'Schets', 'fb', ['foregroundLevel', 'Niveau voorgrond', 'Foreground Level', [1, 15, 11]], ['backgroundLevel', 'Niveau achtergrond', 'Background Level', [1, 15, 7]], ['texture', 'Structuur', 'Texture', ['Canvas', 'Baksteen', 'Jute', 'Zandsteen']], ['scaling', 'Schaal', 'Scaling', [50, 200, 100]], ['relief', 'Reliëf', 'Relief', [0, 50, 4]], ['light', 'Licht van', 'Light', ['Boven', 'Rechtsboven', 'Rechts', 'Rechtsonder', 'Onder', 'Linksonder', 'Links', 'Linksboven']], ['invert', 'Omkeren', 'Invert', 'bool']),
  G('graphicPen', 'Tekenpen', 'Graphic Pen', 'Schets', 'fb', ['strokeLength', 'Streeklengte', 'Stroke Length', [1, 15, 15]], ['lightDarkBalance', 'Balans licht/donker', 'Light Dark Balance', [0, 100, 50]], ['strokeDirection', 'Streekrichting', 'Stroke Direction', ['Schuin rechts', 'Horizontaal', 'Schuin links', 'Verticaal']]),
  G('halftonePattern', 'Rasterpatroon', 'Halftone Pattern', 'Schets', 'fb', ['size', 'Grootte', 'Size', [1, 12, 1]], ['contrast', 'Contrast', 'Contrast', [0, 50, 5]], ['patternType', 'Patroon', 'Pattern Type', ['Punten', 'Cirkels', 'Lijnen']]),
  G('notePaper', 'Briefpapier', 'Note Paper', 'Schets', 'fb', ['imageBalance', 'Balans beeld', 'Image Balance', [0, 50, 25]], ['graininess', 'Korreligheid', 'Graininess', [0, 20, 10]], ['relief', 'Reliëf', 'Relief', [0, 25, 11]]),
  G('photocopy', 'Fotokopie', 'Photocopy', 'Schets', 'fb', ['detail', 'Detail', 'Detail', [1, 24, 7]], ['darkness', 'Donkerte', 'Darkness', [1, 50, 8]]),
  G('plaster', 'Gips', 'Plaster', 'Schets', 'fb', ['imageBalance', 'Balans beeld', 'Image Balance', [0, 50, 20]], ['smoothness', 'Gladheid', 'Smoothness', [1, 15, 2]], ['light', 'Licht van', 'Light', ['Boven', 'Rechtsboven', 'Rechts', 'Rechtsonder', 'Onder', 'Linksonder', 'Links', 'Linksboven']]),
  G('reticulation', 'Reticulatie', 'Reticulation', 'Schets', 'fb', ['density', 'Dichtheid', 'Density', [0, 50, 12]], ['foregroundLevel', 'Niveau voorgrond', 'Foreground Level', [0, 50, 40]], ['backgroundLevel', 'Niveau achtergrond', 'Background Level', [0, 50, 5]]),
  G('stamp', 'Stempel', 'Stamp', 'Schets', 'fb', ['lightDarkBalance', 'Balans licht/donker', 'Light Dark Balance', [0, 50, 25]], ['smoothness', 'Gladheid', 'Smoothness', [1, 50, 5]]),
  G('tornEdges', 'Gescheurde randen', 'Torn Edges', 'Schets', 'fb', ['imageBalance', 'Balans beeld', 'Image Balance', [0, 50, 25]], ['smoothness', 'Gladheid', 'Smoothness', [1, 15, 11]], ['contrast', 'Contrast', 'Contrast', [1, 25, 17]]),
  G('waterPaper', 'Waterpapier', 'Water Paper', 'Schets', '', ['fiberLength', 'Vezellengte', 'Fiber Length', [3, 50, 15]], ['brightness', 'Helderheid', 'Brightness', [0, 100, 60]], ['contrast', 'Contrast', 'Contrast', [0, 100, 80]]),
  G('glowingEdges', 'Gloeiende randen', 'Glowing Edges', 'Stileren', '', ['edgeWidth', 'Randbreedte', 'Edge Width', [1, 14, 2]], ['edgeBrightness', 'Helderheid randen', 'Edge Brightness', [0, 20, 6]], ['smoothness', 'Gladheid', 'Smoothness', [1, 15, 5]]),
  G('craquelure', 'Craquelé', 'Craquelure', 'Structuur', '', ['crackSpacing', 'Afstand barsten', 'Crack Spacing', [2, 100, 15]], ['crackDepth', 'Diepte barsten', 'Crack Depth', [0, 10, 6]], ['crackBrightness', 'Helderheid barsten', 'Crack Brightness', [0, 10, 9]]),
  G('grain', 'Korrel', 'Grain', 'Structuur', 'fb', ['intensity', 'Intensiteit', 'Intensity', [0, 100, 40]], ['contrast', 'Contrast', 'Contrast', [0, 100, 50]], ['grainType', 'Soort korrel', 'Grain Type', ['Gewoon', 'Zacht', 'Strooisel', 'Geklonterd', 'Contrastrijk', 'Vergroot', 'Gestippeld', 'Horizontaal', 'Verticaal', 'Spikkels']]),
  G('mosaicTiles', 'Mozaïektegels', 'Mosaic Tiles', 'Structuur', '', ['tileSize', 'Tegelgrootte', 'Tile Size', [2, 100, 12]], ['groutWidth', 'Voegbreedte', 'Grout Width', [1, 15, 3]], ['lightenGrout', 'Voeg lichter', 'Lighten Grout', [0, 10, 9]]),
  G('patchwork', 'Lappendeken', 'Patchwork', 'Structuur', '', ['squareSize', 'Grootte vakjes', 'Square Size', [0, 10, 4]], ['relief', 'Reliëf', 'Relief', [0, 25, 8]]),
  G('stainedGlass', 'Glas in lood', 'Stained Glass', 'Structuur', 'f', ['cellSize', 'Celgrootte', 'Cell Size', [2, 50, 10]], ['borderThickness', 'Randdikte', 'Border Thickness', [1, 20, 4]], ['lightIntensity', 'Sterkte licht', 'Light Intensity', [0, 10, 3]]),
  G('texturizer', 'Structuur', 'Texturizer', 'Structuur', '', ['texture', 'Structuur', 'Texture', ['Canvas', 'Baksteen', 'Jute', 'Zandsteen']], ['scaling', 'Schaal', 'Scaling', [50, 200, 100]], ['relief', 'Reliëf', 'Relief', [0, 50, 4]], ['light', 'Licht van', 'Light', ['Boven', 'Rechtsboven', 'Rechts', 'Rechtsonder', 'Onder', 'Linksonder', 'Links', 'Linksboven']], ['invert', 'Omkeren', 'Invert', 'bool']),
];

export const GALLERY_BY_ID = Object.fromEntries(GALLERY.map((g) => [g.id, g]));
export const GALLERY_GROUPS = [...new Set(GALLERY.map((g) => g.group))];

/** Eén effect in de stapel. */
export interface GalleryEffect {
  filter: string;
  values: Record<string, number>;
  fg?: string;
  bg?: string;
  glow?: string;
  off?: boolean;
}

export const newEffect = (id: string, fg: string, bg: string): GalleryEffect => {
  const g = GALLERY_BY_ID[id];
  return {
    filter: id,
    values: Object.fromEntries(g.params.map(([k, , , t]) => [k, t !== 'bool' && typeof t[0] === 'number' ? (t[2] as number) : 0])),
    ...(g.colors.includes('f') ? { fg } : {}),
    ...(g.colors.includes('b') ? { bg } : {}),
    ...(g.colors.includes('g') ? { glow: '#009eff' } : {}),
  };
};
