import type { SpindleFrontendContext, SpindleFrontendTeardown } from 'lumiverse-spindle-types';
import { initTagManagerFrontend } from './frontend/app.js';

export function setup(ctx: SpindleFrontendContext): SpindleFrontendTeardown {
  return initTagManagerFrontend(ctx);
}
