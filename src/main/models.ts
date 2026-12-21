// AI-modellen: eenmalig downloaden (pas na toestemming in de interface), controleren met SHA256
// en bewaren in de gebruikersmap. Er wordt alleen gedownload; er gaat nooit een foto naar buiten.
import { app, net } from 'electron';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { AiModelInfo } from '../shared/api';

interface ModelFile {
  /** naam in de map van het model */
  name: string;
  url: string;
  bytes: number;
  sha256: string;
}
interface ModelDef {
  id: string;
  title: string;
  en: string;
  purpose: string;
  licence: string;
  licenceUrl: string;
  source: string;
  files: ModelFile[];
  /** Wordt met YeluStudio meegeleverd (klein): geen download nodig. */
  bundled?: boolean;
}

const HF = 'https://huggingface.co';

/** De modellen die YeluStudio kent. Alleen modellen waarvan de licentie betaald klantwerk toelaat. */
export const MODELS: ModelDef[] = [
  {
    id: 'sam2-small',
    title: 'Selecteren met een klik',
    en: 'Segment Anything 2.1 (small)',
    purpose: 'Selecteert wat je aanklikt: een auto, raam, persoon of meubel.',
    licence: 'Apache-2.0',
    licenceUrl: 'https://github.com/facebookresearch/sam2/blob/main/LICENSE',
    source: `${HF}/onnx-community/sam2.1-hiera-small-ONNX`,
    files: [
      { name: 'vision_encoder.onnx', url: `${HF}/onnx-community/sam2.1-hiera-small-ONNX/resolve/main/onnx/vision_encoder.onnx`, bytes: 467440, sha256: 'aacf1f7137bb6fffcf6bf166abcfabe28f57a76059254f3fb611c4a64a208119' },
      { name: 'vision_encoder.onnx_data', url: `${HF}/onnx-community/sam2.1-hiera-small-ONNX/resolve/main/onnx/vision_encoder.onnx_data`, bytes: 162476288, sha256: '260fd1f0a34e72a3dc79a739e563b4facc0ba75504818b433a1f808e66637456' },
      { name: 'prompt_encoder_mask_decoder.onnx', url: `${HF}/onnx-community/sam2.1-hiera-small-ONNX/resolve/main/onnx/prompt_encoder_mask_decoder.onnx`, bytes: 213114, sha256: '079c59b261f723ff5c6a125e69b0170a957b21c58738c28d2b0394ecd0587d7f' },
      { name: 'prompt_encoder_mask_decoder.onnx_data', url: `${HF}/onnx-community/sam2.1-hiera-small-ONNX/resolve/main/onnx/prompt_encoder_mask_decoder.onnx_data`, bytes: 20958208, sha256: 'f9e59a584ab8ced21fa812c211bc01084204db1c9e92a5ef4fb3a49972b4e864' },
    ],
  },
  {
    id: 'birefnet-lite',
    title: 'Achtergrond verwijderen',
    en: 'BiRefNet lite',
    purpose: 'Maakt een masker rond het onderwerp, ook rond haar en fijne randen.',
    licence: 'MIT',
    licenceUrl: 'https://github.com/ZhengPeng7/BiRefNet/blob/main/LICENSE',
    source: `${HF}/onnx-community/BiRefNet_lite-ONNX`,
    files: [{ name: 'model.onnx', url: `${HF}/onnx-community/BiRefNet_lite-ONNX/resolve/main/onnx/model.onnx`, bytes: 224005088, sha256: '5600024376f572a557870a5eb0afb1e5961636bef4e1e22132025467d0f03333' }],
  },
  {
    id: 'skyseg',
    title: 'Lucht vervangen',
    en: 'Sky segmentation (U-2-Net)',
    purpose: 'Herkent de lucht, ook achter bomen en daklijnen, zodat je ze kunt vervangen.',
    licence: 'MIT',
    licenceUrl: 'https://github.com/xiongzhu666/Sky-Segmentation-and-Post-processing/blob/main/LICENSE',
    source: `${HF}/JianyuanWang/skyseg`,
    files: [{ name: 'skyseg.onnx', url: `${HF}/JianyuanWang/skyseg/resolve/main/skyseg.onnx`, bytes: 175997079, sha256: 'ab9c34c64c3d821220a2886a4a06da4642ffa14d5b30e8d5339056a089aa1d39' }],
  },
  {
    id: 'lama',
    title: 'Object verwijderen',
    en: 'LaMa inpainting',
    purpose: 'Vult een weggepoetst stuk aan met wat er logisch achter zit.',
    licence: 'Apache-2.0',
    licenceUrl: 'https://github.com/advimman/lama/blob/main/LICENSE',
    source: `${HF}/Carve/LaMa-ONNX`,
    files: [{ name: 'lama_fp32.onnx', url: `${HF}/Carve/LaMa-ONNX/resolve/main/lama_fp32.onnx`, bytes: 208044816, sha256: '1faef5301d78db7dda502fe59966957ec4b79dd64e16f03ed96913c7a4eb68d6' }],
  },
  {
    id: 'realesr-general',
    title: 'Opschalen',
    en: 'Real-ESRGAN general x4v3',
    purpose: 'Vergroot een foto 2× of 4× met scherpe, natuurlijke details.',
    licence: 'BSD-3-Clause',
    licenceUrl: 'https://github.com/xinntao/Real-ESRGAN/blob/master/LICENSE',
    source: 'https://github.com/xinntao/Real-ESRGAN (officiële gewichten, door YeluStudio naar ONNX omgezet)',
    bundled: true,
    files: [{ name: 'realesr-general-x4v3.onnx', url: '', bytes: 4866394, sha256: 'bb888d00f50aadb93f988b7b96197dfa5767793f260a7dea2254f08b5100cb33' }],
  },
];

/** Map van de meegeleverde modellen (in de installatie, of in de projectmap tijdens het ontwikkelen). */
function bundledDir(id: string): string {
  const cands = [path.join(process.resourcesPath ?? '', 'models', id), path.join(app.getAppPath(), 'models', id)];
  return cands.find((d) => fs.existsSync(d)) ?? cands[cands.length - 1];
}

export function modelsDir(): string {
  return process.env.YELU_MODELS_DIR || path.join(app.getPath('userData'), 'models');
}

function find(id: string): ModelDef {
  const m = MODELS.find((x) => x.id === id);
  if (!m) throw new Error(`Onbekend AI-model: ${id}`);
  return m;
}

function fileOk(dir: string, f: ModelFile): boolean {
  const p = path.join(dir, f.name);
  try {
    const st = fs.statSync(p);
    return f.bytes > 0 ? st.size === f.bytes : st.size > 0;
  } catch {
    return false;
  }
}

export function modelInfo(id: string): AiModelInfo {
  const m = find(id);
  const dir = m.bundled ? bundledDir(m.id) : path.join(modelsDir(), m.id);
  const installed = m.files.every((f) => fileOk(dir, f));
  return {
    id: m.id,
    title: m.title,
    en: m.en,
    purpose: m.purpose,
    licence: m.licence,
    licenceUrl: m.licenceUrl,
    source: m.source,
    bytes: m.files.reduce((s, f) => s + f.bytes, 0),
    installed,
    dir,
    bundled: !!m.bundled,
  };
}

export const listModels = (): AiModelInfo[] => MODELS.map((m) => modelInfo(m.id));

const running = new Map<string, AbortController>();

/** Downloadt alle bestanden van een model. `progress` krijgt gedownloade en totale bytes. */
export async function downloadModel(id: string, progress: (done: number, total: number) => void): Promise<AiModelInfo> {
  const m = find(id);
  if (m.bundled) return modelInfo(id);
  if (running.has(id)) throw new Error('Dit model wordt al gedownload.');
  const ctrl = new AbortController();
  running.set(id, ctrl);
  const dir = path.join(modelsDir(), m.id);
  fs.mkdirSync(dir, { recursive: true });
  const total = m.files.reduce((s, f) => s + f.bytes, 0);
  let done = 0;
  try {
    for (const f of m.files) {
      if (fileOk(dir, f)) {
        done += f.bytes;
        continue;
      }
      const res = await net.fetch(f.url, { signal: ctrl.signal });
      if (!res.ok || !res.body) throw new Error(`Downloaden mislukt (${res.status}) voor ${f.name}. Controleer je internetverbinding en probeer opnieuw.`);
      const tmp = path.join(dir, f.name + '.part');
      const out = fs.createWriteStream(tmp);
      const hash = crypto.createHash('sha256');
      let n = 0;
      const reader = res.body.getReader();
      try {
        for (;;) {
          const { done: end, value } = await reader.read();
          if (end) break;
          hash.update(value);
          n += value.length;
          if (!out.write(value)) await new Promise<void>((r) => out.once('drain', () => r()));
          progress(done + n, Math.max(total, done + n));
        }
      } finally {
        await new Promise<void>((r) => out.end(() => r()));
      }
      const sum = hash.digest('hex');
      if (f.sha256 && sum !== f.sha256) {
        fs.rmSync(tmp, { force: true });
        throw new Error(`${f.name} is beschadigd aangekomen (controlegetal klopt niet). Probeer opnieuw.`);
      }
      if (f.bytes && n !== f.bytes) {
        fs.rmSync(tmp, { force: true });
        throw new Error(`${f.name} is onvolledig aangekomen. Probeer opnieuw.`);
      }
      fs.renameSync(tmp, path.join(dir, f.name));
      done += n;
    }
    return modelInfo(id);
  } catch (e: any) {
    if (ctrl.signal.aborted) throw new Error('Downloaden geannuleerd.');
    throw e;
  } finally {
    running.delete(id);
  }
}

export function cancelDownload(id: string) {
  running.get(id)?.abort();
}

export function removeModel(id: string) {
  const m = find(id);
  if (m.bundled) throw new Error('Dit model hoort bij YeluStudio en kan niet apart verwijderd worden.');
  fs.rmSync(path.join(modelsDir(), m.id), { recursive: true, force: true });
}
