// Venster Bestandsinfo (File Info): wat er over de foto in het uitvoerbestand komt.
import { useState } from 'react';
import { cleanInfo, INFO_FIELDS, type FileInfo } from '../../core/fileInfo';
import { activeDoc, runTask, setUi, ui } from '../app/store';
import { Modal } from './Dialogs';

export function FileInfoDialog() {
  const d = activeDoc();
  const [v, setV] = useState<FileInfo>(() => ({ ...ui().prefs.info, ...d?.state.info }));
  const [always, setAlways] = useState(!!ui().prefs.info);
  const close = () => setUi({ dialog: null });
  if (!d) return null;
  const save = () => {
    close();
    const info = cleanInfo(v), own = cleanInfo({ author: v.author, copyright: v.copyright });
    if (JSON.stringify(info) !== JSON.stringify(d.history.current.info)) d.commit({ ...d.history.current, info }, 'Bestandsinfo');
    void runTask('Bewaren', async () => setUi({ prefs: await window.yelu.setPrefs({ info: always ? own : undefined }) }), false);
  };
  return (
    <Modal title="Bestandsinfo" en="File Info" onClose={close}>
      <form className="form" onSubmit={(e) => { e.preventDefault(); save(); }}>
        {INFO_FIELDS.map((f) => (
          <label key={f.key} title={f.en}>
            {f.nl}
            {f.long ? <textarea rows={3} value={v[f.key] ?? ''} onChange={(e) => setV({ ...v, [f.key]: e.target.value })} /> : <input type="text" value={v[f.key] ?? ''} onChange={(e) => setV({ ...v, [f.key]: e.target.value })} />}
          </label>
        ))}
        <label className="check"><input type="checkbox" checked={always} onChange={(e) => setAlways(e.target.checked)} /> Maker en copyright bij elke foto invullen</label>
        <p className="hint">Komt in elke JPEG, PNG, WebP en TIFF die je exporteert.</p>
        <footer>
          <button type="button" onClick={close}>Annuleren</button>
          <button type="submit" className="primary">Bewaren</button>
        </footer>
      </form>
    </Modal>
  );
}
