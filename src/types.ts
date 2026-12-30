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
  /** Absent for browser SSO */
  user?: string;
  pass?: string;
  id?: string;
  secret?: string;
  /** 'browser' = SSO in a browser window; 'auto' = basic (user/pass) or OAuth S2S (id/secret) */
  auth: 'auto' | 'browser';
};
