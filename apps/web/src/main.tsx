import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './app/App';
import { bootstrapSession } from './shared/api';
import './app/styles.css';

void bootstrapSession(); // once, outside React: StrictMode runs effects twice and refresh tokens are single-use
createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
