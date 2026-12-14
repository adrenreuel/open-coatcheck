import React from 'react'
import ReactDOM from 'react-dom/client'
import './index.css'
import App from './App.jsx'
import { init } from './lib/store'

init()
ReactDOM.createRoot(document.getElementById('root')).render(<App />)
