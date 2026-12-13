import type { SpindleAPI } from 'lumiverse-spindle-types';
import { initTagManagerBackend } from './backend/index.js';

declare const spindle: SpindleAPI;

initTagManagerBackend(spindle);
