/**
 * JSON helpers for Splice TestTokenV2 provider-less accounts
 * (`TSU.basicAccount p = Account (Some p) None ""`). TestTokenV2 synthesizes their AccountConfig
 * in-choice, so the choice context needs no AccountConfig contract ids.
 */

import { ACCOUNT_CONFIGS_CONTEXT_KEY, MINT_ACCOUNT_ID, TOKEN_RULES_CONTEXT_KEY } from './ids';

export interface Cip56PartyConfig {
  canInitiate: boolean;
  mustApprove: boolean;
}

export interface Cip56Account {
  owner: string | null;
  provider: string | null;
  id: string;
}

export interface Cip56InstrumentId {
  admin: string;
  id: string;
}

export interface Cip56AccountConfigRecord {
  admin: string;
  account: Cip56Account;
  ownerConfig: Cip56PartyConfig;
  providerConfig: Cip56PartyConfig;
}

export interface Cip56Metadata {
  values: Record<string, string>;
}

export interface Cip56ChoiceContext {
  values: Record<string, unknown>;
}

export interface Cip56ExtraArgs {
  context: Cip56ChoiceContext;
  meta: Cip56Metadata;
}

export const emptyMetadata = (): Cip56Metadata => ({ values: {} });

export const emptyChoiceContext = (): Cip56ChoiceContext => ({ values: {} });

export const emptyExtraArgs = (): Cip56ExtraArgs => ({
  context: emptyChoiceContext(),
  meta: emptyMetadata(),
});

/** Provider-less self-custodial account (`basicAccount`). */
export function providerLessAccount(owner: string): Cip56Account {
  return { owner, provider: null, id: '' };
}

/** Special mint-source account (`mintAccount`). */
export function mintAccount(): Cip56Account {
  return { owner: null, provider: null, id: MINT_ACCOUNT_ID };
}

/** Owner can initiate and must approve; provider flags are inert when provider is null. */
export function providerLessAccountConfig(admin: string, owner: string): Cip56AccountConfigRecord {
  return {
    admin,
    account: providerLessAccount(owner),
    ownerConfig: { canInitiate: true, mustApprove: true },
    providerConfig: { canInitiate: false, mustApprove: false },
  };
}

/**
 * Encode ExtraArgs for provider-less flows.
 *
 * `tokenRulesContractId` becomes `testTokenV2/tokenRules`, which TestTokenV2 requires for
 * EventLog lookups on transfer and mint accept. AccountConfig contract ids go under
 * `testTokenV2/accountConfigs`; pure provider-less flows do not need them.
 */
export function encodeProviderLessExtraArgs(
  options: {
    tokenRulesContractId?: string;
    accountConfigContractIds?: readonly string[];
    meta?: Record<string, string>;
  } = {}
): Cip56ExtraArgs {
  const values: Record<string, unknown> = {};

  if (options.tokenRulesContractId) {
    values[TOKEN_RULES_CONTEXT_KEY] = {
      tag: 'AV_ContractId',
      value: options.tokenRulesContractId,
    };
  }

  if (options.accountConfigContractIds && options.accountConfigContractIds.length > 0) {
    values[ACCOUNT_CONFIGS_CONTEXT_KEY] = {
      tag: 'AV_List',
      value: options.accountConfigContractIds.map((cid) => ({
        tag: 'AV_ContractId',
        value: cid,
      })),
    };
  }

  return {
    context: { values },
    meta: { values: { ...(options.meta ?? {}) } },
  };
}
