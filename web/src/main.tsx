import '@fontsource-variable/public-sans/wght.css'
import './style.css'
import { render } from 'preact'
import { App } from './App.tsx'

document.getElementById('app')!.textContent = ''
render(<App />, document.getElementById('app')!)
if ('serviceWorker' in navigator && import.meta.env.PROD) addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}))
