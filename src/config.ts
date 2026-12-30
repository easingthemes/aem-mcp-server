import { PACKAGE_VERSION } from './utils/version.js';

const APP_VERSION = PACKAGE_VERSION;

export const config = {
  APP_VERSION,
  MCP_USERNAME: process.env.MCP_USERNAME || '',
  MCP_PASSWORD: process.env.MCP_PASSWORD || '',
  MCP_PORT: parseInt(process.env.MCP_PORT || '8502', 10),
}
