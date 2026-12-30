// Eigen werkruimtes bewaren, vervangen en verwijderen.
import { useState } from 'react';
import { panels, setUi, toast } from '../app/store';
import { newId } from '../../core/document';
import { ownWorkspaces, saveOwn, setCurrent } from '../app/workspaces';
import { Floating } from './SelectionDialogs';
import { Icon } from './icons';

export function WorkspaceDialog() {
  const [list, setList] = useState(ownWorkspaces());
  const [name, setName] = useState('');
  const close = () => setUi({ dialog: null });
  const n = name.trim(), same = list.find((w) => w.name.toLowerCase() === n.toLowerCase());
  const put = (next: typeof list) => {
    saveOwn(next);
    setList(next);
  };
  const save = () => {
    const cur = panels.snapshot();
    if (!n || !cur) return;
    const w = { id: same?.id ?? newId('w'), name: n, ...cur };
    put(same ? list.map((x) => (x.id === same.id ? w : x)) : [...list, w]);
    setCurrent(w.id);
    close();
    toast(`Werkruimte "${n}" bewaard. Je vindt ze bij Venster > Werkruimte.`);
  };
  return (
    <Floating title="Werkruimte bewaren" en="New Workspace" onClose={close}>
      <form className="form" onSubmit={(e) => { e.preventDefault(); save(); }}>
        <label title="Name">
          Naam
          <input autoFocus value={name} maxLength={40} onChange={(e) => setName(e.target.value)} />
        </label>
        <p className="hint">Bewaart welke panelen open staan, waar ze staan en hoe groot ze zijn.</p>
        {list.length > 0 && (
          <div className="workspace-list">
            {list.map((w) => (
              <div key={w.id}>
                <button type="button" className="link" title="Deze naam opnieuw gebruiken" onClick={() => setName(w.name)}>{w.name}</button>
                <button type="button" className="icon-btn" title={`"${w.name}" verwijderen (Delete Workspace)`} onClick={() => put(list.filter((x) => x.id !== w.id))}><Icon.trash size={14} /></button>
              </div>
            ))}
          </div>
        )}
        <footer>
          <button type="button" onClick={close}>Sluiten</button>
          <button className="primary" disabled={!n}>{same ? 'Vervangen' : 'Bewaren'}</button>
        </footer>
      </form>
    </Floating>
  );
}
