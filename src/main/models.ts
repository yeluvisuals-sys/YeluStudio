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
    id: 'clipseg',
    title: 'Selecteren met tekst',
    en: 'Text-prompted segmentation (CLIPSeg)',
    purpose: 'Selecteert wat je beschrijft ("auto", "persoon", "raam"); ook voor mensen verwijderen.',
    licence: 'Apache-2.0',
    licenceUrl: 'https://huggingface.co/CIDAS/clipseg-rd64-refined',
    source: `${HF}/Xenova/clipseg-rd64-refined`,
    files: [
      { name: 'model_fp16.onnx', url: `${HF}/Xenova/clipseg-rd64-refined/resolve/main/onnx/model_fp16.onnx`, bytes: 273352075, sha256: 'd48cea46f0db7ef90f2ea6de5587ac38f779bc6920f6e8f24e5a0696fee803f9' },
      { name: 'tokenizer.json', url: `${HF}/Xenova/clipseg-rd64-refined/resolve/main/tokenizer.json`, bytes: 2224080, sha256: '342739d4a4b111d4b1bda83a96f5c518e1b162cc597252ac89ded17681791d31' },
    ],
  },
  {
    id: 'depth-anything-v2-small',
    title: 'Dieptekaart',
    en: 'Depth estimation (Depth Anything V2 Small)',
    purpose: 'Schat hoe ver elk deel van de foto weg is; voor lensvervaging met diepte.',
    licence: 'Apache-2.0',
    licenceUrl: 'https://huggingface.co/depth-anything/Depth-Anything-V2-Small',
    source: `${HF}/onnx-community/depth-anything-v2-small`,
    files: [{ name: 'model_fp16.onnx', url: `${HF}/onnx-community/depth-anything-v2-small/resolve/4472b7362082ad9968fee890ca0f1e5aca36b93d/onnx/model_fp16.onnx`, bytes: 49642442, sha256: '2df6223f206b5164e21f664ace61dabeb9bb6a49b8b5a3e00510b4807d0f5b04' }],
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
    id: 'sd15-inpaint',
    title: 'Generatief vullen en uitbreiden',
    en: 'Stable Diffusion 1.5 Inpainting (fp16)',
    purpose: 'Tekent nieuwe inhoud in een selectie of buiten de rand van de foto, eventueel volgens een korte beschrijving. Duurt 1 tot 3 minuten.',
    licence: 'CreativeML OpenRAIL-M, met gebruiksbeperkingen (niet misleiden, niemand schaden)',
    licenceUrl: 'https://huggingface.co/spaces/CompVis/stable-diffusion-license',
    source: `${HF}/sona-forge/sd15-inpainting-fp16 en ${HF}/sona-forge/sd15-base-fp16`,
    files: [
      { name: 'unet/model.onnx', url: `${HF}/sona-forge/sd15-inpainting-fp16/resolve/main/unet/model.onnx`, bytes: 1720173976, sha256: 'a3726e1944ec2fbc9596096cd001520aea789367f329360ee34eb520c751de16' },
      { name: 'text_encoder/model.onnx', url: `${HF}/sona-forge/sd15-base-fp16/resolve/main/text_encoder/model.onnx`, bytes: 246476214, sha256: 'da837d5d2df136df347d0e8d7114d295d634d32b37b77be60418a7117d1f669b' },
      { name: 'vae_encoder/model.onnx', url: `${HF}/sona-forge/sd15-base-fp16/resolve/main/vae_encoder/model.onnx`, bytes: 68430493, sha256: 'f089c1a57c6f68370fc4def7d3eeabb860a4e625e0d352c04acd8707c46683e2' },
      { name: 'vae_decoder/model.onnx', url: `${HF}/sona-forge/sd15-base-fp16/resolve/main/vae_decoder/model.onnx`, bytes: 99094195, sha256: 'ff78d16a387ece4e102e2548a8dbd93f048269bc23ac65fac3acff0ba88b6161' },
      { name: 'vocab.json', url: `${HF}/sona-forge/sd15-base-fp16/resolve/main/tokenizer/vocab.json`, bytes: 1059962, sha256: 'e089ad92ba36837a0d31433e555c8f45fe601ab5c221d4f607ded32d9f7a4349' },
      { name: 'merges.txt', url: `${HF}/sona-forge/sd15-base-fp16/resolve/main/tokenizer/merges.txt`, bytes: 524619, sha256: '9fd691f7c8039210e0fced15865466c65820d09b63988b0174bfe25de299051a' },
    ],
  },
  {
    id: 'lcm-lora-sd15',
    title: 'Snel generatief vullen',
    en: 'LCM-LoRA voor Stable Diffusion 1.5',
    purpose: 'Laat generatief vullen en uitbreiden in enkele stappen werken. Wordt één keer in het vulmodel verwerkt; dat neemt 1,7 GB extra schijfruimte in.',
    licence: 'CreativeML OpenRAIL++-M, met gebruiksbeperkingen (niet misleiden, niemand schaden)',
    licenceUrl: 'https://huggingface.co/latent-consistency/lcm-lora-sdv1-5',
    source: `${HF}/latent-consistency/lcm-lora-sdv1-5`,
    files: [{ name: 'pytorch_lora_weights.safetensors', url: `${HF}/latent-consistency/lcm-lora-sdv1-5/resolve/main/pytorch_lora_weights.safetensors`, bytes: 134621556, sha256: '8f90d840e075ff588a58e22c6586e2ae9a6f7922996ee6649a7f01072333afe4' }],
  },
  {
    id: 'face-landmarker',
    title: 'Gezichten herkennen',
    en: 'MediaPipe Face Landmarker',
    purpose: 'Vindt gezichten, ogen en mond: voor ogen dicht in de selectiehulp, portretretouche en uitvloeien.',
    licence: 'Apache-2.0',
    licenceUrl: 'https://github.com/google-ai-edge/mediapipe/blob/master/LICENSE',
    source: 'https://ai.google.dev/edge/mediapipe/solutions/vision/face_landmarker (officiële gewichten, door YeluStudio naar ONNX omgezet)',
    bundled: true,
    files: [
      { name: 'face_detector.onnx', url: '', bytes: 418454, sha256: 'aa9fd84fd446e135048199dc44d5565cb17e26d20949c8e14bd332ce02e2ec00' },
      { name: 'face_landmarks_detector.onnx', url: '', bytes: 4920995, sha256: '0fbf64c5ddcf373335197ea1778a4055627dd5b17c479c941bb5059753306408' },
      { name: 'face_blendshapes.onnx', url: '', bytes: 1883710, sha256: '6315c3f6fa4e9eab8766d0609e0823c09e720f9e6b285538178e77467f69cbac' },
    ],
  },
  {
    id: 'siglip2-b32',
    title: 'Trefwoorden voorstellen',
    en: 'SigLIP 2 (ViT-B/32, 256 px)',
    purpose: 'Herkent wat er op een foto staat en stelt Nederlandse trefwoorden voor.',
    licence: 'Apache-2.0',
    licenceUrl: 'https://github.com/google-research/big_vision/blob/main/LICENSE',
    source: 'https://github.com/google-research/big_vision (officiële gewichten, door YeluStudio naar ONNX omgezet)',
    bundled: true,
    files: [
      { name: 'vision.onnx', url: '', bytes: 95348722, sha256: '1078e192c27e68d96e37cc062780262a1718571cfa41d070e443729bee058328' },
      { name: 'woorden.bin', url: '', bytes: 554496, sha256: '5eb7ccb0aab31937ad3edd701f67321fb6d152e07a35587ac08813649e670371' },
      { name: 'woorden.json', url: '', bytes: 10371, sha256: '5b99532513961c437642a5822795ecd4d65a8646877a0461ccf76988284f17e4' },
    ],
  },
  {
    id: 'taalmodel',
    title: 'Bewerken met een opdracht',
    en: 'Qwen3.5 4B',
    purpose: 'Begrijpt in gewone taal hoe je de foto wil zien en kiest de bewerkingen.',
    licence: 'Apache-2.0',
    licenceUrl: 'https://www.apache.org/licenses/LICENSE-2.0',
    source: `${HF}/unsloth/Qwen3.5-4B-GGUF (gewichten van ${HF}/Qwen/Qwen3.5-4B)`,
    files: [{ name: 'Qwen3.5-4B-Q4_K_M.gguf', url: `${HF}/unsloth/Qwen3.5-4B-GGUF/resolve/main/Qwen3.5-4B-Q4_K_M.gguf`, bytes: 2740937888, sha256: '00fe7986ff5f6b463e62455821146049db6f9313603938a70800d1fb69ef11a4' }],
  },
  {
    id: 'scunet',
    title: 'Ruis verminderen',
    en: 'SCUNet (real noise, PSNR)',
    purpose: 'Haalt ruis weg uit foto’s met hoge ISO en houdt details scherp.',
    licence: 'Apache-2.0',
    licenceUrl: 'https://github.com/cszn/SCUNet/blob/main/LICENSE',
    source: 'https://github.com/cszn/SCUNet (officiële gewichten, door YeluStudio naar ONNX omgezet)',
    bundled: true,
    files: [{ name: 'scunet_color_real_psnr.onnx', url: '', bytes: 74506420, sha256: '1efe5c488817172ec4a74451127ed61e231c8d9f6aa9bb908b3fe824377417df' }],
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
export function bundledDir(id: string): string {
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
    // alleen voor de cloudtests: een gelijkwaardige modelvariant met een andere grootte toelaten
    if (process.env.YELU_TEST_MODEL_ANY === '1' && f.name === 'model_fp16.onnx' && fs.existsSync(path.join(dir, 'model.onnx'))) return true;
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
      fs.mkdirSync(path.dirname(tmp), { recursive: true });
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
