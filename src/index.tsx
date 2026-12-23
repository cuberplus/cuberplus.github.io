import { createRoot } from 'react-dom/client';
import 'bootstrap/dist/css/bootstrap.min.css';
import './CSS/index.css';
import '../timer/src/CSS/style.css';
import '../timer/src/CSS/AverageDialog.css';
import '@cuberplus/navigation/style.css';
import Site from './Site';
import { registerWorker } from './pwa/pwa';
import type { GeneratedAlgorithms } from './database/advanced';

if (import.meta.hot) {
  let update = 0;
  import.meta.hot.on('cuberplus-advanced-solutions', async (solutions: Record<string, GeneratedAlgorithms>) => {
    const current = ++update;
    const { updateGeneratedAlgorithms } = await import('./database/customAlgorithms');
    if (current === update) updateGeneratedAlgorithms(solutions);
  });
}
createRoot(document.getElementById('root')!).render(<Site />);
void registerWorker(import.meta.env.PROD);
