import { ConfigurationError } from "./errors";

export const QMS_TESTNET_CHAIN_ID = 19480;

export interface Bindings {
  QMS_CHAIN_ID?: string;
  FACTORY_ADDRESS?: string;
  CORS_ALLOWED_ORIGINS?: string;
  SUPABASE_URL?: string;
  SUPABASE_SERVICE_ROLE_KEY?: string;
}

export interface ApiConfig {
  chainId: typeof QMS_TESTNET_CHAIN_ID;
  factoryAddress: string;
  supabaseUrl: string;
  supabaseServiceRoleKey: string;
}

function requiredValue(value: string | undefined): string {
  const result = value?.trim();
  if (!result) {
    throw new ConfigurationError();
  }
  return result;
}

function parseAddress(value: string | undefined): string {
  const address = requiredValue(value);
  if (!/^0x[0-9a-fA-F]{40}$/.test(address)) {
    throw new ConfigurationError();
  }
  return address.toLowerCase();
}

function parseSupabaseUrl(value: string | undefined): string {
  let url: URL;
  try {
    url = new URL(requiredValue(value));
  } catch {
    throw new ConfigurationError();
  }

  if (
    url.protocol !== "https:" ||
    !url.hostname ||
    url.username ||
    url.password ||
    url.pathname !== "/" ||
    url.search ||
    url.hash
  ) {
    throw new ConfigurationError();
  }
  return url.origin;
}

export function readApiConfig(env: Bindings): ApiConfig {
  if (requiredValue(env.QMS_CHAIN_ID) !== String(QMS_TESTNET_CHAIN_ID)) {
    throw new ConfigurationError();
  }

  return {
    chainId: QMS_TESTNET_CHAIN_ID,
    factoryAddress: parseAddress(env.FACTORY_ADDRESS),
    supabaseUrl: parseSupabaseUrl(env.SUPABASE_URL),
    supabaseServiceRoleKey: requiredValue(env.SUPABASE_SERVICE_ROLE_KEY),
  };
}
