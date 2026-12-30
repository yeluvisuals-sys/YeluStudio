import { createRoot } from 'react-dom/client';
import 'dockview-react/dist/styles/dockview.css';
import './styles.css';
import { App } from './App';
import { registerFonts } from './doc/fonts';

registerFonts();

createRoot(document.getElementById('root')!).render(<App />);
