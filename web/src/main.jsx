import { createRoot } from 'react-dom/client';
import './styles.css';
import App from './App.jsx';
import { RouterProvider } from './router.jsx';
import { ToastProvider } from './components/ui.jsx';

createRoot(document.getElementById('root')).render(
  <RouterProvider>
    <ToastProvider>
      <App />
    </ToastProvider>
  </RouterProvider>,
);
