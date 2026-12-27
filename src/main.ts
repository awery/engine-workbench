import './styles.css';
import { ENGINES } from './engines';
import { App } from './ui/App';

const app = new App(document.getElementById('app')!, ENGINES);
// handy in the browser console: window.bench.instance.sim, and so on
(window as unknown as { bench: unknown }).bench = app.bench;
void app.start();
