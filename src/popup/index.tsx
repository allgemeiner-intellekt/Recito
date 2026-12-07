import React from 'react';
import { createRoot } from 'react-dom/client';
import { Popup } from './Popup';
import '@shared/design.css';

const root = createRoot(document.getElementById('root')!);
root.render(<Popup />);
