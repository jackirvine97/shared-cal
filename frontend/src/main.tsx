import '@fontsource-variable/fraunces'
import '@fontsource-variable/inter'
import './styles/base.css'
import './styles/app.css'
import './styles/sheet.css'
import './styles/settings.css'

import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'

import App from './App'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
