import { createRoot } from 'react-dom/client';
import { App } from './App';
import './styles.css';
import { Providers } from './ui';

createRoot(document.getElementById('root')!).render(
  <Providers>
    <App />
  </Providers>,
);
