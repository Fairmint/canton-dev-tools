export function getErrorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  if (typeof error === 'string') {
    return error;
  }
  return String(error);
}

export type ContractNetwork = 'mainnet' | 'devnet';

export function isContractNetwork(value: string): value is ContractNetwork {
  return value === 'mainnet' || value === 'devnet';
}

/** The package.json fields used by codegen and release helpers. */
export interface PackageJson {
  name?: string;
  version?: string;
  private?: boolean;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
  'peer-dependencies'?: Record<string, string>;
  publishConfig?: { access?: string };
  repository?: string | { type?: string; url?: string };
  [key: string]: unknown;
}
