export type CliParams = {
  host?: string;
  user?: string;
  pass?: string;
  id?: string;
  secret?: string;
  /** 'browser' = per-user SSO login in a browser window; otherwise basic or OAuth S2S from the given credentials */
  auth?: 'auto' | 'browser';
  mcpPort?: number;
  mcpHost?: string;
  transport?: 'http' | 'stdio';
  instances?: string;
};

export type InstanceConfig = {
  name: string;
  host: string;
  user: string;
  pass: string;
  id?: string;
  secret?: string;
  auth?: 'auto' | 'browser';
};
