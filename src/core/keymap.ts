// Sneltoetsen: elke actie heeft standaardtoetsen; de gebruiker kan ze aanpassen.

export interface ActionDef {
  id: string;
  nl: string;
  en: string;
  group: string;
  keys: string[];
}

export const ACTIONS: ActionDef[] = [
  { id: 'file.new', nl: 'Nieuw document', en: 'New', group: 'Bestand', keys: ['Ctrl+N'] },
  { id: 'file.open', nl: 'Openen', en: 'Open', group: 'Bestand', keys: ['Ctrl+O'] },
  { id: 'file.openProject', nl: 'Project openen', en: 'Open Project', group: 'Bestand', keys: ['Ctrl+Shift+O'] },
  { id: 'file.place', nl: 'Afbeelding plaatsen als laag', en: 'Place Image as Layer', group: 'Bestand', keys: ['Ctrl+Shift+P'] },
  { id: 'file.save', nl: 'Project opslaan', en: 'Save', group: 'Bestand', keys: ['Ctrl+S'] },
  { id: 'file.saveAs', nl: 'Project opslaan als', en: 'Save As', group: 'Bestand', keys: ['Ctrl+Shift+S'] },
  { id: 'file.savePsd', nl: 'Opslaan als PSD…', en: 'Save as Photoshop (PSD)', group: 'Bestand', keys: [] },
  { id: 'file.print', nl: 'Afdrukken…', en: 'Print', group: 'Bestand', keys: ['Ctrl+P'] },
  { id: 'file.export', nl: 'Exporteren', en: 'Export', group: 'Bestand', keys: ['Ctrl+Alt+Shift+W'] },
  { id: 'file.batch', nl: 'Batch verwerken…', en: 'Batch', group: 'Bestand', keys: [] },
  { id: 'file.mergeHdr', nl: 'HDR en belichtingen samenvoegen…', en: 'Merge to HDR', group: 'Bestand', keys: [] },
  { id: 'file.stack', nl: 'Opnamen stapelen…', en: 'Stack Images', group: 'Bestand', keys: [] },
  { id: 'file.focusStack', nl: 'Focus stacking…', en: 'Focus Stacking', group: 'Bestand', keys: [] },
  { id: 'file.panorama', nl: 'Panorama samenvoegen…', en: 'Photomerge', group: 'Bestand', keys: [] },
  { id: 'file.close', nl: 'Document sluiten', en: 'Close', group: 'Bestand', keys: ['Ctrl+W'] },
  { id: 'edit.undo', nl: 'Ongedaan maken', en: 'Undo', group: 'Bewerken', keys: ['Ctrl+Z'] },
  { id: 'edit.redo', nl: 'Opnieuw', en: 'Redo', group: 'Bewerken', keys: ['Ctrl+Shift+Z'] },
  { id: 'edit.cut', nl: 'Knippen', en: 'Cut', group: 'Bewerken', keys: ['Ctrl+X'] },
  { id: 'edit.copy', nl: 'Kopiëren', en: 'Copy', group: 'Bewerken', keys: ['Ctrl+C'] },
  { id: 'edit.copyMerged', nl: 'Samengevoegd kopiëren', en: 'Copy Merged', group: 'Bewerken', keys: ['Ctrl+Shift+C'] },
  { id: 'edit.paste', nl: 'Plakken', en: 'Paste', group: 'Bewerken', keys: ['Ctrl+V'] },
  { id: 'edit.pastePlace', nl: 'Plakken op dezelfde plaats', en: 'Paste in Place', group: 'Bewerken', keys: ['Ctrl+Shift+V', 'Ctrl+Alt+V'] },
  { id: 'edit.pasteInto', nl: 'Plakken in de selectie', en: 'Paste Into', group: 'Bewerken', keys: ['Ctrl+Alt+Shift+V'] },
  { id: 'edit.pasteNew', nl: 'Plakken als nieuw document', en: 'New from Clipboard', group: 'Bewerken', keys: [] },
  { id: 'edit.fillFg', nl: 'Vullen met voorgrondkleur', en: 'Fill with Foreground', group: 'Bewerken', keys: ['Alt+Backspace'] },
  { id: 'edit.fillBg', nl: 'Vullen met achtergrondkleur', en: 'Fill with Background', group: 'Bewerken', keys: ['Ctrl+Backspace'] },
  { id: 'edit.contentFill', nl: 'Inhoudbewust vullen', en: 'Content-Aware Fill', group: 'Bewerken', keys: ['Shift+Backspace'] },
  { id: 'edit.replaceSky', nl: 'Lucht vervangen (AI)…', en: 'Sky Replacement (AI, local)', group: 'Bewerken', keys: [] },
  { id: 'edit.genFill', nl: 'Generatief vullen (AI)…', en: 'Generative Fill (AI, local)', group: 'Bewerken', keys: [] },
  { id: 'edit.genVariants', nl: 'Andere variant kiezen…', en: 'Generative Fill Variations', group: 'Bewerken', keys: [] },
  { id: 'edit.removeObject', nl: 'Object verwijderen (AI)', en: 'Remove Object (AI, local)', group: 'Bewerken', keys: ['Ctrl+Shift+Backspace'] },
  { id: 'edit.removeWithShadow', nl: 'Object met schaduw verwijderen (AI)', en: 'Remove Object and Shadow (AI, local)', group: 'Bewerken', keys: [] },
  { id: 'edit.distractions', nl: 'Storende dingen zoeken (AI)…', en: 'Find Distractions (AI, local)', group: 'Bewerken', keys: [] },
  { id: 'edit.freeTransform', nl: 'Vrije transformatie', en: 'Free Transform', group: 'Bewerken', keys: ['Ctrl+T'] },
  { id: 'edit.perspectiveWarp', nl: 'Vervormen in perspectief', en: 'Perspective Warp', group: 'Bewerken', keys: [] },
  { id: 'edit.warp', nl: 'Verdraaien', en: 'Warp', group: 'Bewerken', keys: [] },
  { id: 'edit.removePeople', nl: 'Mensen verwijderen (AI)', en: 'Remove People (AI, local)', group: 'Bewerken', keys: [] },
  { id: 'edit.glare', nl: 'Schittering verminderen…', en: 'Reduce Glare / Reflection', group: 'Bewerken', keys: [] },
  { id: 'edit.puppet', nl: 'Marionet verdraaien…', en: 'Puppet Warp', group: 'Bewerken', keys: [] },
  { id: 'edit.caScale', nl: 'Inhoudbewust schalen…', en: 'Content-Aware Scale', group: 'Bewerken', keys: ['Ctrl+Alt+Shift+C'] },
  { id: 'edit.flipH', nl: 'Horizontaal spiegelen', en: 'Flip Horizontal', group: 'Bewerken', keys: [] },
  { id: 'edit.flipV', nl: 'Verticaal spiegelen', en: 'Flip Vertical', group: 'Bewerken', keys: [] },
  { id: 'edit.rot90', nl: '90° rechtsom draaien', en: 'Rotate 90° Clockwise', group: 'Bewerken', keys: [] },
  { id: 'edit.rot-90', nl: '90° linksom draaien', en: 'Rotate 90° Counter Clockwise', group: 'Bewerken', keys: [] },
  { id: 'edit.rot180', nl: '180° draaien', en: 'Rotate 180°', group: 'Bewerken', keys: [] },
  { id: 'edit.clear', nl: 'Wissen (laag of selectie)', en: 'Clear', group: 'Bewerken', keys: ['Delete'] },
  { id: 'edit.shortcuts', nl: 'Sneltoetsen', en: 'Keyboard Shortcuts', group: 'Bewerken', keys: ['Ctrl+Alt+Shift+K'] },
  { id: 'layer.new', nl: 'Nieuwe laag', en: 'New Layer', group: 'Laag', keys: ['Ctrl+Shift+N'] },
  { id: 'layer.duplicate', nl: 'Laag dupliceren / selectie kopiëren naar nieuwe laag', en: 'Duplicate Layer / Layer via Copy', group: 'Laag', keys: ['Ctrl+J'] },
  { id: 'layer.cutToLayer', nl: 'Selectie knippen naar nieuwe laag', en: 'Layer via Cut', group: 'Laag', keys: ['Ctrl+Shift+J'] },
  { id: 'layer.delete', nl: 'Laag verwijderen', en: 'Delete Layer', group: 'Laag', keys: [] },
  { id: 'layer.group', nl: 'Lagen groeperen', en: 'Group Layers', group: 'Laag', keys: ['Ctrl+G'] },
  { id: 'layer.ungroup', nl: 'Groep opheffen', en: 'Ungroup Layers', group: 'Laag', keys: ['Ctrl+Shift+G'] },
  { id: 'layer.clip', nl: 'Uitknipmasker maken/opheffen', en: 'Create/Release Clipping Mask', group: 'Laag', keys: ['Ctrl+Alt+G'] },
  { id: 'layer.addMask', nl: 'Laagmasker toevoegen', en: 'Add Layer Mask', group: 'Laag', keys: [] },
  { id: 'layer.removeBg', nl: 'Achtergrond verwijderen (AI)', en: 'Remove Background (AI, local)', group: 'Laag', keys: [] },
  { id: 'layer.match', nl: 'Samenstelling gelijktrekken…', en: 'Harmonize (local)', group: 'Laag', keys: [] },
  { id: 'text.toShape', nl: 'Tekst naar vorm', en: 'Convert to Shape', group: 'Laag', keys: [] },
  { id: 'text.spell', nl: 'Spelling nakijken…', en: 'Check Spelling', group: 'Laag', keys: [] },
  { id: 'layer.toPath', nl: 'Pad maken van tekst of vorm', en: 'Create Work Path', group: 'Laag', keys: [] },
  { id: 'path.toShape', nl: 'Vorm maken van pad', en: 'Define Shape from Path', group: 'Laag', keys: [] },
  { id: 'shape.points', nl: 'Punten van de vorm bewerken', en: 'Convert Shape to Regular Path', group: 'Laag', keys: [] },
  { id: 'shape.unite', nl: 'Vormen samenvoegen', en: 'Unite Shapes', group: 'Laag', keys: [] },
  { id: 'shape.subtract', nl: 'Bovenste vorm aftrekken', en: 'Subtract Front Shape', group: 'Laag', keys: [] },
  { id: 'shape.intersect', nl: 'Alleen de overlap', en: 'Unite Shapes at Overlap', group: 'Laag', keys: [] },
  { id: 'shape.exclude', nl: 'Alles behalve de overlap', en: 'Subtract Shapes at Overlap', group: 'Laag', keys: [] },
  { id: 'layer.decontaminate', nl: 'Kleurranden wegwerken…', en: 'Decontaminate Colors / Defringe', group: 'Laag', keys: [] },
  { id: 'layer.invertMask', nl: 'Masker omkeren', en: 'Invert Mask', group: 'Laag', keys: ['Ctrl+I'] },
  { id: 'layer.toggleMaskTarget', nl: 'Schilderen op masker/laag', en: 'Toggle Mask Editing', group: 'Laag', keys: ['Ctrl+\\'] },
  { id: 'raw.copySettings', nl: 'RAW-instellingen kopiëren', en: 'Copy Develop Settings', group: 'Laag', keys: ['Alt+Shift+C'] },
  { id: 'raw.pasteSettings', nl: 'RAW-instellingen plakken', en: 'Paste Develop Settings', group: 'Laag', keys: ['Alt+Shift+V'] },
  { id: 'raw.pasteAll', nl: 'RAW-instellingen naar alle open foto\'s', en: 'Sync Settings', group: 'Laag', keys: [] },
  { id: 'raw.virtualCopy', nl: 'Virtuele kopie maken', en: 'Create Virtual Copy', group: 'Laag', keys: [] },
  { id: 'view.library', nl: 'Bibliotheek / bewerken wisselen', en: 'Library / Develop', group: 'Weergave', keys: ['Ctrl+Alt+L'] },
  { id: 'history.snapshot', nl: 'Momentopname maken', en: 'New Snapshot', group: 'Bewerken', keys: [] },
  { id: 'layer.rawEdit', nl: 'RAW-instellingen bewerken…', en: 'Edit RAW Settings', group: 'Laag', keys: ['Ctrl+Shift+A'] },
  { id: 'adjust.curves', nl: 'Aanpassingslaag: Curven…', en: 'New Adjustment Layer: Curves', group: 'Laag', keys: ['Ctrl+M'] },
  { id: 'adjust.levels', nl: 'Aanpassingslaag: Niveaus…', en: 'New Adjustment Layer: Levels', group: 'Laag', keys: ['Ctrl+L'] },
  { id: 'adjust.exposure', nl: 'Aanpassingslaag: Belichting…', en: 'New Adjustment Layer: Exposure', group: 'Laag', keys: [] },
  { id: 'adjust.hsl', nl: 'Aanpassingslaag: Kleurtoon/verzadiging (HSL)…', en: 'New Adjustment Layer: Hue/Saturation', group: 'Laag', keys: ['Ctrl+U'] },
  { id: 'adjust.colorBalance', nl: 'Aanpassingslaag: Kleurbalans…', en: 'New Adjustment Layer: Color Balance', group: 'Laag', keys: ['Ctrl+B'] },
  { id: 'adjust.blackWhite', nl: 'Aanpassingslaag: Zwart-wit…', en: 'New Adjustment Layer: Black & White', group: 'Laag', keys: ['Ctrl+Alt+Shift+B'] },
  { id: 'adjust.lut', nl: 'Aanpassingslaag: Kleur opzoeken (3D-LUT)…', en: 'New Adjustment Layer: Color Lookup', group: 'Laag', keys: [] },
  { id: 'adjust.brightnessContrast', nl: 'Aanpassingslaag: Helderheid/contrast…', en: 'New Adjustment Layer: Brightness/Contrast', group: 'Laag', keys: [] },
  { id: 'adjust.shadowsHighlights', nl: 'Aanpassingslaag: Schaduwen/hooglichten…', en: 'New Adjustment Layer: Shadows/Highlights', group: 'Laag', keys: [] },
  { id: 'adjust.vibrance', nl: 'Aanpassingslaag: Levendigheid…', en: 'New Adjustment Layer: Vibrance', group: 'Laag', keys: [] },
  { id: 'adjust.photoFilter', nl: 'Aanpassingslaag: Fotofilter…', en: 'New Adjustment Layer: Photo Filter', group: 'Laag', keys: [] },
  { id: 'adjust.channelMixer', nl: 'Aanpassingslaag: Kanaalmixer…', en: 'New Adjustment Layer: Channel Mixer', group: 'Laag', keys: [] },
  { id: 'adjust.selectiveColor', nl: 'Aanpassingslaag: Selectieve kleur…', en: 'New Adjustment Layer: Selective Color', group: 'Laag', keys: [] },
  { id: 'adjust.matchColor', nl: 'Aanpassingslaag: Kleur afstemmen op andere foto…', en: 'New Adjustment Layer: Match Color', group: 'Laag', keys: [] },
  { id: 'adjust.invert', nl: 'Aanpassingslaag: Omkeren…', en: 'New Adjustment Layer: Invert', group: 'Laag', keys: [] },
  { id: 'adjust.posterize', nl: 'Aanpassingslaag: Posteriseren…', en: 'New Adjustment Layer: Posterize', group: 'Laag', keys: [] },
  { id: 'adjust.threshold', nl: 'Aanpassingslaag: Drempel…', en: 'New Adjustment Layer: Threshold', group: 'Laag', keys: [] },
  { id: 'adjust.gradientMap', nl: 'Aanpassingslaag: Verlooptoewijzing…', en: 'New Adjustment Layer: Gradient Map', group: 'Laag', keys: [] },
  { id: 'adjust.clarity', nl: 'Aanpassingslaag: Lokale helderheid…', en: 'New Adjustment Layer: Clarity', group: 'Laag', keys: [] },
  { id: 'adjust.dehaze', nl: 'Aanpassingslaag: Nevel verwijderen…', en: 'New Adjustment Layer: Dehaze', group: 'Laag', keys: [] },
  { id: 'adjust.grain', nl: 'Aanpassingslaag: Korrel…', en: 'New Adjustment Layer: Grain', group: 'Laag', keys: [] },
  { id: 'adjust.fillColor', nl: 'Vullaag: Kleur…', en: 'New Fill Layer: Solid Color', group: 'Laag', keys: [] },
  { id: 'adjust.fillGradient', nl: 'Vullaag: Verloop…', en: 'New Fill Layer: Gradient', group: 'Laag', keys: [] },
  { id: 'adjust.fillPattern', nl: 'Vullaag: Patroon…', en: 'New Fill Layer: Pattern', group: 'Laag', keys: [] },
  { id: 'image.autoTone', nl: 'Automatisch toon', en: 'Auto Tone', group: 'Afbeelding', keys: ['Ctrl+Shift+L'] },
  { id: 'image.autoContrast', nl: 'Automatisch contrast', en: 'Auto Contrast', group: 'Afbeelding', keys: ['Ctrl+Alt+Shift+L'] },
  { id: 'image.autoColor', nl: 'Automatisch kleur', en: 'Auto Color', group: 'Afbeelding', keys: ['Ctrl+Shift+B'] },
  { id: 'edit.defineBrush', nl: 'Penseel maken van selectie of foto', en: 'Define Brush Preset', group: 'Bewerken', keys: [] },
  { id: 'edit.definePattern', nl: 'Patroon maken van selectie of foto', en: 'Define Pattern', group: 'Bewerken', keys: [] },
  { id: 'image.genExpand', nl: 'Generatief uitbreiden (AI)…', en: 'Generative Expand (AI, local)', group: 'Afbeelding', keys: [] },
  { id: 'image.windowPull', nl: 'Ramen ophalen (AI)', en: 'Window Pull (AI, local)', group: 'Afbeelding', keys: [] },
  { id: 'file.tether', nl: 'Tethered fotograferen…', en: 'Tethered Capture', group: 'Bestand', keys: [] },
  { id: 'file.script', nl: 'Script uitvoeren…', en: 'Run Script', group: 'Bestand', keys: [] },
  { id: 'filter.reflection', nl: 'Weerspiegeling in water…', en: 'Water Reflection', group: 'Filter', keys: [] },
  { id: 'filter.lensBlur', nl: 'Lensvervaging met diepte (AI)…', en: 'Lens Blur (AI depth, local)', group: 'Filter', keys: [] },
  { id: 'filter.lamps', nl: 'Eigen lampen (AI)…', en: 'Relight with your own lights (AI depth, local)', group: 'Filter', keys: [] },
  { id: 'image.social', nl: 'Socialmediaformaat…', en: 'Social Media Format', group: 'Afbeelding', keys: [] },
  { id: 'image.portrait', nl: 'Portretretouche (AI)…', en: 'Portrait Retouch (AI, local)', group: 'Afbeelding', keys: [] },
  { id: 'image.dusk', nl: 'Dag naar avond (AI)', en: 'Day to Dusk (AI, local)', group: 'Afbeelding', keys: [] },
  { id: 'image.upscale2', nl: 'Opschalen 2× (AI)', en: 'Super Resolution 2× (AI, local)', group: 'Afbeelding', keys: [] },
  { id: 'image.upscale4', nl: 'Opschalen 4× (AI)', en: 'Super Resolution 4× (AI, local)', group: 'Afbeelding', keys: [] },
  { id: 'edit.prompt', nl: 'Bewerken met een opdracht (AI)…', en: 'Edit with a Text Prompt (AI, local)', group: 'Bewerken', keys: ['Ctrl+Alt+P'] },
  { id: 'image.modeRgb', nl: 'RGB-kleur', en: 'RGB Color', group: 'Afbeelding', keys: [] },
  { id: 'image.modeGray', nl: 'Grijswaarden', en: 'Grayscale', group: 'Afbeelding', keys: [] },
  { id: 'image.modeCmyk', nl: 'CMYK-kleur', en: 'CMYK Color', group: 'Afbeelding', keys: [] },
  { id: 'image.modeLab', nl: 'Lab-kleur', en: 'Lab Color', group: 'Afbeelding', keys: [] },
  { id: 'image.inkProfile', nl: 'CMYK-profiel kiezen…', en: 'Choose CMYK Profile', group: 'Afbeelding', keys: [] },
  { id: 'image.size', nl: 'Beeldgrootte…', en: 'Image Size', group: 'Afbeelding', keys: ['Ctrl+Alt+I'] },
  { id: 'image.canvas', nl: 'Canvasgrootte…', en: 'Canvas Size', group: 'Afbeelding', keys: ['Ctrl+Alt+C'] },
  { id: 'image.applyImage', nl: 'Afbeelding toepassen…', en: 'Apply Image', group: 'Afbeelding', keys: [] },
  { id: 'image.calculations', nl: 'Berekeningen…', en: 'Calculations', group: 'Afbeelding', keys: [] },
  { id: 'image.crop', nl: 'Bijsnijden en rechtzetten…', en: 'Crop and Straighten', group: 'Afbeelding', keys: ['C'] },
  { id: 'image.straighten', nl: 'Automatisch rechtzetten', en: 'Auto Straighten', group: 'Afbeelding', keys: [] },
  { id: 'image.geometry', nl: 'Lens en perspectief…', en: 'Lens Correction / Perspective', group: 'Afbeelding', keys: ['Ctrl+Shift+R'] },
  { id: 'filter.last', nl: 'Laatste filter herhalen', en: 'Last Filter', group: 'Filter', keys: ['Ctrl+Alt+F'] },
  { id: 'layer.toSmart', nl: 'Omzetten naar slim object', en: 'Convert to Smart Object', group: 'Laag', keys: [] },
  { id: 'layer.editContents', nl: 'Inhoud van slim object bewerken', en: 'Edit Contents (Smart Object)', group: 'Laag', keys: [] },
  { id: 'file.placeLinked', nl: 'Gekoppelde afbeelding plaatsen…', en: 'Place Linked', group: 'Bestand', keys: [] },
  { id: 'layer.updateLinks', nl: 'Alle gekoppelde inhoud bijwerken', en: 'Update All Modified Content', group: 'Laag', keys: [] },
  { id: 'layer.newArtboard', nl: 'Nieuw tekengebied…', en: 'New Artboard', group: 'Laag', keys: [] },
  { id: 'layer.artboardFromLayers', nl: 'Tekengebied van lagen', en: 'Artboard from Layers', group: 'Laag', keys: [] },
  { id: 'layer.releaseArtboard', nl: 'Tekengebied opheffen', en: 'Ungroup Artboard', group: 'Laag', keys: [] },
  { id: 'file.exportBoards', nl: 'Tekengebieden exporteren…', en: 'Artboards to Files', group: 'Bestand', keys: [] },
  { id: 'file.series', nl: 'Reeks uit een lijst (namen, foto\'s)…', en: 'Data-Driven Graphics', group: 'Bestand', keys: [] },
  { id: 'file.sheet', nl: 'Contactblad…', en: 'Contact Sheet', group: 'Bestand', keys: [] },
  { id: 'file.exportComps', nl: 'Laagcomposities exporteren…', en: 'Layer Comps to Files', group: 'Bestand', keys: [] },
  { id: 'view.brushes', nl: 'Penselen', en: 'Brushes', group: 'Weergave', keys: ['F5'] },
  { id: 'view.cloneSource', nl: 'Kloonbron', en: 'Clone Source', group: 'Weergave', keys: [] },
  { id: 'view.comps', nl: 'Laagcomposities', en: 'Layer Comps', group: 'Weergave', keys: [] },
  { id: 'layer.style', nl: 'Laagstijl…', en: 'Layer Style…', group: 'Laag', keys: [] },
  { id: 'layer.blendOptions', nl: 'Overvloeiopties…', en: 'Blending Options…', group: 'Laag', keys: [] },
  { id: 'layer.copyStyle', nl: 'Laagstijl kopiëren', en: 'Copy Layer Style', group: 'Laag', keys: [] },
  { id: 'layer.pasteStyle', nl: 'Laagstijl plakken', en: 'Paste Layer Style', group: 'Laag', keys: [] },
  { id: 'layer.addVectorMask', nl: 'Vectormasker toevoegen', en: 'Add Vector Mask', group: 'Laag', keys: [] },
  { id: 'layer.deleteVectorMask', nl: 'Vectormasker verwijderen', en: 'Delete Vector Mask', group: 'Laag', keys: [] },
  { id: 'layer.rasterizeVectorMask', nl: 'Vectormasker omzetten in laagmasker', en: 'Rasterize Vector Mask', group: 'Laag', keys: [] },
  { id: 'layer.clearStyle', nl: 'Laagstijl wissen', en: 'Clear Layer Style', group: 'Laag', keys: [] },
  { id: 'layer.rasterize', nl: 'Laag rasteren', en: 'Rasterize Layer', group: 'Laag', keys: [] },
  { id: 'layer.mergeDown', nl: 'Lagen samenvoegen', en: 'Merge Layers / Merge Down', group: 'Laag', keys: ['Ctrl+E'] },
  { id: 'layer.mergeVisible', nl: 'Zichtbare lagen samenvoegen', en: 'Merge Visible', group: 'Laag', keys: ['Ctrl+Shift+E'] },
  { id: 'layer.stampVisible', nl: 'Zichtbare lagen stempelen (nieuwe laag)', en: 'Stamp Visible', group: 'Laag', keys: ['Ctrl+Alt+Shift+E'] },
  { id: 'layer.flatten', nl: 'Afbeelding plat maken', en: 'Flatten Image', group: 'Laag', keys: [] },
  { id: 'filter.aiDenoise', nl: 'Ruis verminderen (AI)…', en: 'Denoise (AI, local)', group: 'Filter', keys: [] },
  { id: 'filter.liquify', nl: 'Uitvloeien…', en: 'Liquify', group: 'Filter', keys: ['Ctrl+Shift+X'] },
  { id: 'layer.freqSep', nl: 'Frequentiescheiding…', en: 'Frequency Separation', group: 'Laag', keys: [] },
  { id: 'layer.autoAlign', nl: 'Lagen automatisch uitlijnen', en: 'Auto-Align Layers', group: 'Laag', keys: [] },
  { id: 'align.left', nl: 'Links uitlijnen', en: 'Align Left Edges', group: 'Laag', keys: [] },
  { id: 'align.centerH', nl: 'Horizontaal centreren', en: 'Align Horizontal Centers', group: 'Laag', keys: [] },
  { id: 'align.right', nl: 'Rechts uitlijnen', en: 'Align Right Edges', group: 'Laag', keys: [] },
  { id: 'align.top', nl: 'Boven uitlijnen', en: 'Align Top Edges', group: 'Laag', keys: [] },
  { id: 'align.centerV', nl: 'Verticaal centreren', en: 'Align Vertical Centers', group: 'Laag', keys: [] },
  { id: 'align.bottom', nl: 'Onder uitlijnen', en: 'Align Bottom Edges', group: 'Laag', keys: [] },
  { id: 'distribute.h', nl: 'Middens horizontaal verdelen', en: 'Distribute Horizontal Centers', group: 'Laag', keys: [] },
  { id: 'distribute.v', nl: 'Middens verticaal verdelen', en: 'Distribute Vertical Centers', group: 'Laag', keys: [] },
  { id: 'distribute.gapsH', nl: 'Gelijke tussenruimte horizontaal', en: 'Distribute Horizontal Spacing', group: 'Laag', keys: [] },
  { id: 'distribute.gapsV', nl: 'Gelijke tussenruimte verticaal', en: 'Distribute Vertical Spacing', group: 'Laag', keys: [] },
  { id: 'layer.lock', nl: 'Laag vergrendelen/ontgrendelen', en: 'Lock/Unlock Layer', group: 'Laag', keys: ['Ctrl+/'] },
  { id: 'layer.raise', nl: 'Laag omhoog', en: 'Bring Forward', group: 'Laag', keys: ['Ctrl+]'] },
  { id: 'layer.lower', nl: 'Laag omlaag', en: 'Send Backward', group: 'Laag', keys: ['Ctrl+['] },
  { id: 'layer.toFront', nl: 'Laag naar voren', en: 'Bring to Front', group: 'Laag', keys: ['Ctrl+Shift+]'] },
  { id: 'layer.toBack', nl: 'Laag naar achteren', en: 'Send to Back', group: 'Laag', keys: ['Ctrl+Shift+['] },
  { id: 'layer.selectAll', nl: 'Alle lagen kiezen', en: 'Select All Layers', group: 'Laag', keys: ['Ctrl+Alt+A'] },
  { id: 'layer.link', nl: 'Lagen koppelen of losmaken', en: 'Link Layers', group: 'Laag', keys: [] },
  { id: 'layer.deleteHidden', nl: 'Verborgen lagen verwijderen', en: 'Delete Hidden Layers', group: 'Laag', keys: [] },
  { id: 'layer.applyMask', nl: 'Masker toepassen op de pixels', en: 'Apply Layer Mask', group: 'Laag', keys: [] },
  { id: 'layer.linkMask', nl: 'Masker koppelen of losmaken', en: 'Link/Unlink Layer Mask', group: 'Laag', keys: [] },
  { id: 'layer.copyToDoc', nl: 'Kopiëren naar ander document…', en: 'Duplicate Layer to Document', group: 'Laag', keys: [] },
  { id: 'layer.exportEach', nl: 'Lagen als bestanden exporteren…', en: 'Layers to Files', group: 'Laag', keys: [] },
  { id: 'layer.replaceContents', nl: 'Inhoud vervangen…', en: 'Replace Contents', group: 'Laag', keys: [] },
  { id: 'layer.styleToLayers', nl: 'Laagstijl naar losse lagen', en: 'Create Layers from Style', group: 'Laag', keys: [] },
  { id: 'layer.toSelection', nl: 'Laag als selectie laden', en: 'Load Layer as Selection', group: 'Laag', keys: [] },
  { id: 'layer.selectUp', nl: 'Laag erboven selecteren', en: 'Select Layer Above', group: 'Laag', keys: ['Alt+]'] },
  { id: 'layer.selectDown', nl: 'Laag eronder selecteren', en: 'Select Layer Below', group: 'Laag', keys: ['Alt+['] },
  { id: 'select.all', nl: 'Alles selecteren', en: 'Select All', group: 'Selecteren', keys: ['Ctrl+A'] },
  { id: 'select.deselect', nl: 'Deselecteren', en: 'Deselect', group: 'Selecteren', keys: ['Ctrl+D'] },
  { id: 'select.reselect', nl: 'Opnieuw selecteren', en: 'Reselect', group: 'Selecteren', keys: ['Ctrl+Shift+D'] },
  { id: 'select.invert', nl: 'Selectie omkeren', en: 'Inverse', group: 'Selecteren', keys: ['Ctrl+Shift+I'] },
  { id: 'path.toSelection', nl: 'Pad naar selectie', en: 'Make Selection from Path', group: 'Paden', keys: ['Ctrl+Enter'] },
  { id: 'path.fromSelection', nl: 'Pad maken van selectie…', en: 'Make Work Path', group: 'Paden', keys: [] },
  { id: 'path.fill', nl: 'Pad vullen met voorgrondkleur', en: 'Fill Path', group: 'Paden', keys: [] },
  { id: 'path.stroke', nl: 'Pad omlijnen met penseel', en: 'Stroke Path', group: 'Paden', keys: [] },
  { id: 'path.new', nl: 'Nieuw pad', en: 'New Path', group: 'Paden', keys: [] },
  { id: 'path.delete', nl: 'Pad verwijderen', en: 'Delete Path', group: 'Paden', keys: [] },
  { id: 'path.hide', nl: 'Pad verbergen', en: 'Hide Path', group: 'Paden', keys: [] },
  { id: 'select.transform', nl: 'Selectie transformeren', en: 'Transform Selection', group: 'Selecteren', keys: [] },
  { id: 'select.quickMask', nl: 'Snelmasker aan/uit', en: 'Quick Mask Mode', group: 'Selecteren', keys: ['Q'] },
  { id: 'select.save', nl: 'Selectie bewaren als kanaal', en: 'Save Selection', group: 'Selecteren', keys: [] },
  { id: 'select.text', nl: 'Met tekst (AI)…', en: 'Select by Text Prompt (AI, local)', group: 'Selecteren', keys: ['Ctrl+Alt+Shift+S'] },
  { id: 'select.subject', nl: 'Onderwerp (AI)', en: 'Subject (AI, local)', group: 'Selecteren', keys: [] },
  { id: 'select.colorRange', nl: 'Kleurbereik…', en: 'Color Range', group: 'Selecteren', keys: [] },
  { id: 'select.refine', nl: 'Rand verfijnen…', en: 'Refine Edge', group: 'Selecteren', keys: ['Ctrl+Alt+R'] },
  { id: 'select.addShadow', nl: 'Uitbreiden met schaduw', en: 'Add Shadow to Selection', group: 'Selecteren', keys: [] },
  { id: 'select.feather', nl: 'Doezelen…', en: 'Feather', group: 'Selecteren', keys: ['Shift+F6'] },
  { id: 'select.expand', nl: 'Uitbreiden…', en: 'Expand', group: 'Selecteren', keys: [] },
  { id: 'select.contract', nl: 'Inkrimpen…', en: 'Contract', group: 'Selecteren', keys: [] },
  { id: 'select.border', nl: 'Rand…', en: 'Border', group: 'Selecteren', keys: [] },
  { id: 'select.smooth', nl: 'Vloeiend maken…', en: 'Smooth', group: 'Selecteren', keys: [] },
  { id: 'view.zoomIn', nl: 'Inzoomen', en: 'Zoom In', group: 'Weergave', keys: ['Ctrl+=', 'Ctrl+Shift+=', 'Ctrl++'] },
  { id: 'view.zoomOut', nl: 'Uitzoomen', en: 'Zoom Out', group: 'Weergave', keys: ['Ctrl+-'] },
  { id: 'view.fit', nl: 'Passend in venster', en: 'Fit on Screen', group: 'Weergave', keys: ['Ctrl+0'] },
  { id: 'view.actual', nl: '100 % (ware grootte)', en: 'Actual Pixels', group: 'Weergave', keys: ['Ctrl+1'] },
  { id: 'view.resetRotation', nl: 'Rotatie herstellen', en: 'Reset Rotation', group: 'Weergave', keys: ['Escape'] },
  { id: 'view.proof', nl: 'Drukproef', en: 'Proof Colors', group: 'Weergave', keys: ['Ctrl+Y'] },
  { id: 'view.gamut', nl: 'Gamutwaarschuwing', en: 'Gamut Warning', group: 'Weergave', keys: ['Ctrl+Shift+Y'] },
  { id: 'view.proofSetup', nl: 'Drukproef instellen…', en: 'Proof Setup', group: 'Weergave', keys: [] },
  { id: 'view.chan0', nl: 'Kanaal: RGB', en: 'RGB Channel', group: 'Weergave', keys: ['Ctrl+2'] },
  { id: 'view.chan1', nl: 'Kanaal: rood', en: 'Red Channel', group: 'Weergave', keys: ['Ctrl+3'] },
  { id: 'view.chan2', nl: 'Kanaal: groen', en: 'Green Channel', group: 'Weergave', keys: ['Ctrl+4'] },
  { id: 'view.chan3', nl: 'Kanaal: blauw', en: 'Blue Channel', group: 'Weergave', keys: ['Ctrl+5'] },
  { id: 'view.clipping', nl: 'Clippingwaarschuwing', en: 'Clipping Warning', group: 'Weergave', keys: ['Alt+J'] },
  { id: 'view.before', nl: 'Voor/na (zonder aanpassingslagen)', en: 'Before/After', group: 'Weergave', keys: ['\\'] },
  { id: 'view.rulers', nl: 'Linialen tonen/verbergen', en: 'Show/Hide Rulers', group: 'Weergave', keys: ['Ctrl+R'] },
  { id: 'view.guides', nl: 'Hulplijnen tonen/verbergen', en: 'Show/Hide Guides', group: 'Weergave', keys: ['Ctrl+;'] },
  { id: 'view.lockGuides', nl: 'Hulplijnen vergrendelen', en: 'Lock Guides', group: 'Weergave', keys: ['Ctrl+Alt+;'] },
  { id: 'view.snap', nl: 'Magnetisch uitlijnen', en: 'Snap', group: 'Weergave', keys: ['Ctrl+Shift+;'] },
  { id: 'view.grid', nl: 'Raster tonen/verbergen', en: 'Show/Hide Grid', group: 'Weergave', keys: ['Ctrl+\''] },
  { id: 'view.gridSize', nl: 'Rasterafstand…', en: 'Grid Settings', group: 'Weergave', keys: [] },
  { id: 'view.notes', nl: 'Notities tonen/verbergen', en: 'Show/Hide Notes', group: 'Weergave', keys: [] },
  { id: 'window.second', nl: 'Tweede venster', en: 'New Window for Document', group: 'Weergave', keys: [] },
  { id: 'window.saveWorkspace', nl: 'Werkruimte bewaren of verwijderen…', en: 'New / Delete Workspace', group: 'Weergave', keys: [] },
  { id: 'window.resetWorkspace', nl: 'Werkruimte herstellen', en: 'Reset Workspace', group: 'Weergave', keys: [] },
  { id: 'view.clearGuides', nl: 'Hulplijnen wissen', en: 'Clear Guides', group: 'Weergave', keys: [] },
  { id: 'tool.marquee', nl: 'Selectiekader (rechthoek/ovaal/rond)', en: 'Marquee Tool', group: 'Gereedschap', keys: ['M'] },
  { id: 'tool.lasso', nl: 'Lasso (vrij/veelhoek)', en: 'Lasso Tool', group: 'Gereedschap', keys: ['L'] },
  { id: 'tool.wand', nl: 'Toverstaf', en: 'Magic Wand Tool', group: 'Gereedschap', keys: ['W'] },
  { id: 'tool.brush', nl: 'Penseel/potlood/kleur vervangen', en: 'Brush / Pencil / Color Replacement Tool', group: 'Gereedschap', keys: ['B'] },
  { id: 'tool.retouch', nl: 'Retoucheren (snel, penseel, patch, verplaatsen, rode ogen)', en: 'Healing Tools', group: 'Gereedschap', keys: ['J'] },
  { id: 'tool.stamp', nl: 'Kloonstempel', en: 'Clone Stamp Tool', group: 'Gereedschap', keys: ['S'] },
  { id: 'tool.blur', nl: 'Vervagen/verscherpen/natte vinger', en: 'Blur / Sharpen / Smudge Tool', group: 'Gereedschap', keys: ['Y'] },
  { id: 'tool.tone', nl: 'Tegenhouden/doordrukken/spons', en: 'Dodge / Burn / Sponge Tool', group: 'Gereedschap', keys: ['O'] },
  { id: 'tool.history', nl: 'Historiepenseel', en: 'History Brush Tool', group: 'Gereedschap', keys: ['Shift+Y'] },
  { id: 'tool.gradient', nl: 'Verloop/emmer', en: 'Gradient / Paint Bucket Tool', group: 'Gereedschap', keys: ['G'] },
  { id: 'tool.move', nl: 'Verplaatsen', en: 'Move Tool', group: 'Gereedschap', keys: ['V'] },
  { id: 'tool.pen', nl: 'Pennen', en: 'Pen Tools', group: 'Gereedschap', keys: ['P'] },
  { id: 'tool.pathsel', nl: 'Padselectie/direct selecteren', en: 'Path / Direct Selection Tool', group: 'Gereedschap', keys: ['A'] },
  { id: 'tool.eraser', nl: 'Gum (gewoon/achtergrond/tover)', en: 'Eraser Tools', group: 'Gereedschap', keys: ['E'] },
  { id: 'tool.eyedropper', nl: 'Pipet/meetlat/notitie', en: 'Eyedropper / Ruler / Note Tool', group: 'Gereedschap', keys: ['I'] },
  { id: 'tool.text', nl: 'Tekst (horizontaal/verticaal)', en: 'Type Tools', group: 'Gereedschap', keys: ['T'] },
  { id: 'tool.shape', nl: 'Vormen', en: 'Shape Tools', group: 'Gereedschap', keys: ['U'] },
  { id: 'tool.hand', nl: 'Hand', en: 'Hand Tool', group: 'Gereedschap', keys: ['H'] },
  { id: 'tool.zoom', nl: 'Zoomen', en: 'Zoom Tool', group: 'Gereedschap', keys: ['Z'] },
  { id: 'tool.rotate', nl: 'Weergave roteren', en: 'Rotate View Tool', group: 'Gereedschap', keys: ['R'] },
  { id: 'color.swap', nl: 'Kleuren omwisselen', en: 'Swap Colors', group: 'Gereedschap', keys: ['X'] },
  { id: 'color.reset', nl: 'Standaardkleuren', en: 'Default Colors', group: 'Gereedschap', keys: ['D'] },
  { id: 'brush.smaller', nl: 'Penseel kleiner', en: 'Decrease Brush Size', group: 'Gereedschap', keys: ['['] },
  { id: 'brush.larger', nl: 'Penseel groter', en: 'Increase Brush Size', group: 'Gereedschap', keys: [']'] },
  { id: 'brush.softer', nl: 'Penseel zachter', en: 'Decrease Hardness', group: 'Gereedschap', keys: ['Shift+['] },
  { id: 'brush.harder', nl: 'Penseel harder', en: 'Increase Hardness', group: 'Gereedschap', keys: ['Shift+]'] },
  { id: 'view.panels', nl: 'Panelen verbergen of tonen', en: 'Show/Hide Panels', group: 'Weergave', keys: ['Tab'] },
  { id: 'view.fullscreen', nl: 'Volledig scherm', en: 'Full Screen Mode', group: 'Weergave', keys: ['F'] },
  { id: 'view.nextDoc', nl: 'Volgend document', en: 'Next Document', group: 'Weergave', keys: ['Ctrl+Tab'] },
  { id: 'view.prevDoc', nl: 'Vorig document', en: 'Previous Document', group: 'Weergave', keys: ['Ctrl+Shift+Tab'] },
  { id: 'view.edges', nl: 'Selectieranden', en: 'Selection Edges', group: 'Weergave', keys: ['Ctrl+H'] },
];

export const ACTION_BY_ID: Record<string, ActionDef> = Object.fromEntries(ACTIONS.map((a) => [a.id, a]));

/** Zet een toetsaanslag om naar een vaste notatie zoals "Ctrl+Shift+Z". */
export function eventToChord(e: { key: string; code?: string; ctrlKey: boolean; metaKey: boolean; altKey: boolean; shiftKey: boolean }): string | null {
  let key = e.key;
  if (['Control', 'Shift', 'Alt', 'Meta', 'AltGraph'].includes(key)) return null;
  // de letter die op de toets staat telt (azerty!); met Alt kan dat een ander teken zijn, dan de plaats van de toets
  if (/^[a-z]$/i.test(key)) key = key.toUpperCase();
  else if (e.code?.startsWith('Key')) key = e.code.slice(3);
  else if (e.code?.startsWith('Digit')) key = e.code.slice(5);
  else if (e.code === 'BracketLeft') key = '[';
  else if (e.code === 'BracketRight') key = ']';
  else if (e.code === 'Backslash') key = '\\';
  else if (e.code === 'Semicolon') key = ';';
  else if (e.code === 'Quote') key = "'";
  else if (e.code === 'Slash') key = '/';
  else if (e.code === 'Equal') key = '=';
  else if (e.code === 'Minus') key = '-';
  else if (e.code === 'NumpadAdd') key = '+';
  else if (e.code === 'NumpadSubtract') key = '-';
  else if (key === ' ') key = 'Space';
  else if (key.length === 1) key = key.toUpperCase();
  const parts: string[] = [];
  if (e.ctrlKey || e.metaKey) parts.push('Ctrl');
  if (e.altKey) parts.push('Alt');
  if (e.shiftKey) parts.push('Shift');
  parts.push(key);
  return parts.join('+');
}

export type Keymap = Record<string, string[]>;

export function effectiveKeymap(overrides: Keymap): Keymap {
  const out: Keymap = {};
  for (const a of ACTIONS) out[a.id] = overrides[a.id] ?? a.keys;
  return out;
}

export function chordIndex(map: Keymap): Map<string, string> {
  const idx = new Map<string, string>();
  for (const [id, keys] of Object.entries(map)) for (const k of keys) if (!idx.has(k)) idx.set(k, id);
  return idx;
}

/** Acties die dezelfde toets gebruiken als `chord` (behalve `exceptId`). */
export function conflicts(map: Keymap, chord: string, exceptId: string): string[] {
  return Object.entries(map)
    .filter(([id, keys]) => id !== exceptId && keys.includes(chord))
    .map(([id]) => id);
}

/** Leesbare weergave in het Nederlands (Ctrl blijft Ctrl op Windows-toetsenborden). */
export function prettyChord(c: string): string {
  return c.replace('Backspace', '⌫').replace('Delete', 'Del').replace('Escape', 'Esc');
}
