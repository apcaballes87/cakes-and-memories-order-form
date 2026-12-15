
import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { addressHashFor } from './utils/addressPath';

// /address/<psid> (the bot's link) opens the address page.
const addressHash = addressHashFor(window.location.pathname, window.location.hash);
if (addressHash) window.history.replaceState(null, '', addressHash);

const rootElement = document.getElementById('root');
if (!rootElement) {
  throw new Error("Could not find root element to mount to");
}

const root = ReactDOM.createRoot(rootElement);
root.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
