import { render } from 'preact';
import './styles.css';
import { App } from './ui/App';
import { prefs } from './state/store';
import { installKeyboard } from './ui/keyboard';
import { startAutosave } from './persistence/project';

document.documentElement.dataset.theme = prefs.value.theme;
installKeyboard();
startAutosave();
import('./library/custom').then((m) => m.loadCustomItems()).catch(() => undefined);
render(<App />, document.getElementById('app')!);

// Debug / test hook (used by the Playwright smoke tests).
import * as store from './state/store';
(window as unknown as { planform: unknown }).planform = { store };
