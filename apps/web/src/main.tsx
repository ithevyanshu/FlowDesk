import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { applyPanelWidths } from './panelWidths'
import '@fontsource-variable/bricolage-grotesque/standard.css'
import '@fontsource-variable/hanken-grotesk'
import './index.css'
import App from './App.tsx'

applyPanelWidths()
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
