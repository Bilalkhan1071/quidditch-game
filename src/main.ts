import { App } from './game/app';
import './ui/style.css';

const canvas = document.querySelector<HTMLCanvasElement>('#view')!;
const ui = document.querySelector<HTMLElement>('#ui')!;

try {
  new App(canvas, ui);
} catch (error) {
  console.error(error);
  ui.textContent = 'The game could not start. It needs a desktop browser with WebGL 2 and hardware acceleration turned on.';
}
