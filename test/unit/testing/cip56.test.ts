import {
  ACCOUNT_CONFIGS_CONTEXT_KEY,
  TOKEN_RULES_CONTEXT_KEY,
  TOKEN_RULES_TEMPLATE_ID,
  TRANSFER_FACTORY_INTERFACE_ID,
  TRANSFER_INSTRUCTION_INTERFACE_ID,
  buildTokenRulesCreateCommand,
  buildTokenRulesOfferMintCommand,
  buildTransferFactoryTransferCommand,
  buildTransferInstructionAcceptCommand,
  encodeProviderLessExtraArgs,
  formatDamlNumeric,
  parseTransferInstructionResult,
  providerLessAccount,
  providerLessAccountConfig,
  spliceTestTokenV2Instrument,
  toCreateCommand,
  toExerciseCommand,
} from '../../../src/testing';

describe('CIP-56 / CIP-112 Splice TestTokenV2 helpers', (): void => {
  it('builds provider-less accounts and AccountConfig records', (): void => {
    expect(providerLessAccount('Alice::party')).toEqual({
      owner: 'Alice::party',
      provider: null,
      id: '',
    });
    expect(providerLessAccountConfig('Admin::party', 'Alice::party')).toEqual({
      admin: 'Admin::party',
      account: { owner: 'Alice::party', provider: null, id: '' },
      ownerConfig: { canInitiate: true, mustApprove: true },
      providerConfig: { canInitiate: false, mustApprove: false },
    });
    expect(spliceTestTokenV2Instrument('Admin::party')).toEqual({
      admin: 'Admin::party',
      id: 'X2',
    });
  });

  it('encodes ExtraArgs with TokenRules context for provider-less flows', (): void => {
    const extra = encodeProviderLessExtraArgs({
      tokenRulesContractId: 'cid-token-rules',
      meta: { reason: 'unit-test' },
    });
    expect(extra.context.values[TOKEN_RULES_CONTEXT_KEY]).toEqual({
      tag: 'AV_ContractId',
      value: 'cid-token-rules',
    });
    expect(extra.context.values[ACCOUNT_CONFIGS_CONTEXT_KEY]).toBeUndefined();
    expect(extra.meta.values).toEqual({ reason: 'unit-test' });
  });

  it('builds TokenRules create, OfferMint, TransferFactory_Transfer, and Accept commands', (): void => {
    const create = buildTokenRulesCreateCommand({ admin: 'Admin::party' });
    expect(create.templateId).toBe(TOKEN_RULES_TEMPLATE_ID);
    expect(create.createArgument).toEqual({ admin: 'Admin::party' });

    const mint = buildTokenRulesOfferMintCommand({
      tokenRulesContractId: 'cid-rules',
      admin: 'Admin::party',
      receiver: 'Alice::party',
      amount: '100.0',
      offeredAt: '2026-01-01T00:00:00Z',
    });
    expect(mint.choice).toBe('TokenRules_OfferMint');
    expect(mint.choiceArgument['instrumentId']).toEqual({
      admin: 'Admin::party',
      id: 'X2',
    });
    expect(mint.choiceArgument['receiver']).toEqual(providerLessAccount('Alice::party'));
    expect(mint.choiceArgument['amount']).toBe('100');

    const tinyMint = buildTokenRulesOfferMintCommand({
      tokenRulesContractId: 'cid-rules',
      admin: 'Admin::party',
      receiver: 'Alice::party',
      amount: 0.0000001,
      offeredAt: '2026-01-01T00:00:00Z',
    });
    expect(tinyMint.choiceArgument['amount']).toBe('0.0000001');
    expect(formatDamlNumeric(0.0000001)).toBe('0.0000001');
    expect(formatDamlNumeric('1.2500000000')).toBe('1.25');
    expect(() => formatDamlNumeric(0.00000000001)).toThrow(/cannot be represented exactly/);

    const transfer = buildTransferFactoryTransferCommand({
      transferFactoryContractId: 'cid-rules',
      admin: 'Admin::party',
      sender: 'Alice::party',
      receiver: 'Bob::party',
      amount: '10.0',
      inputHoldingCids: ['cid-holding-1'],
      requestedAt: '2026-01-01T00:00:00Z',
      executeBefore: '2026-01-08T00:00:00Z',
      extraArgs: encodeProviderLessExtraArgs({ tokenRulesContractId: 'cid-rules' }),
    });
    expect(transfer.templateId).toBe(TRANSFER_FACTORY_INTERFACE_ID);
    expect(transfer.choice).toBe('TransferFactory_Transfer');
    expect(transfer.choiceArgument['actors']).toEqual(['Alice::party']);
    expect(transfer.choiceArgument['transfer']).toMatchObject({
      sender: providerLessAccount('Alice::party'),
      receiver: providerLessAccount('Bob::party'),
      instrumentId: spliceTestTokenV2Instrument('Admin::party'),
      amount: '10',
    });

    const fractionalTransfer = buildTransferFactoryTransferCommand({
      transferFactoryContractId: 'cid-rules',
      admin: 'Admin::party',
      sender: 'Alice::party',
      receiver: 'Bob::party',
      amount: '0.5',
      inputHoldingCids: ['cid-holding-1'],
      requestedAt: '2026-01-01T00:00:00Z',
      executeBefore: '2026-01-08T00:00:00Z',
    });
    expect((fractionalTransfer.choiceArgument['transfer'] as { amount: string }).amount).toBe(
      '0.5'
    );
    const accept = buildTransferInstructionAcceptCommand({
      transferInstructionContractId: 'cid-instr',
      actors: ['Bob::party'],
      extraArgs: encodeProviderLessExtraArgs({ tokenRulesContractId: 'cid-rules' }),
    });
    expect(accept.templateId).toBe(TRANSFER_INSTRUCTION_INTERFACE_ID);
    expect(accept.choice).toBe('TransferInstruction_Accept');
    expect(accept.choiceArgument['actors']).toEqual(['Bob::party']);
  });

  it('parses TransferInstructionResult JSON and wraps ledger commands', (): void => {
    expect(
      parseTransferInstructionResult({
        output: {
          tag: 'TransferInstructionResult_Completed',
          value: { receiverHoldingCids: ['h1'] },
        },
        senderChangeCids: [],
        meta: { values: {} },
      })
    ).toEqual({ type: 'Completed', receiverHoldingCids: ['h1'] });

    expect(
      parseTransferInstructionResult({
        output: { tag: 'TransferInstructionResult_Pending', value: 'cid-direct' },
        senderChangeCids: [],
        meta: { values: {} },
      })
    ).toEqual({ type: 'Pending', transferInstructionCid: 'cid-direct' });

    expect(
      parseTransferInstructionResult({
        output: {
          tag: 'TransferInstructionResult_Pending',
          value: { transferInstructionCid: 'cid-pending' },
        },
        senderChangeCids: [],
        meta: { values: {} },
      })
    ).toEqual({ type: 'Pending', transferInstructionCid: 'cid-pending' });

    const create = buildTokenRulesCreateCommand({ admin: 'Admin::party' });
    expect(toCreateCommand(create)).toEqual({
      CreateCommand: {
        templateId: TOKEN_RULES_TEMPLATE_ID,
        createArguments: { admin: 'Admin::party' },
      },
    });

    const accept = buildTransferInstructionAcceptCommand({
      transferInstructionContractId: 'cid-instr',
      actors: ['Bob::party'],
    });
    expect(toExerciseCommand(accept)).toEqual({
      ExerciseCommand: {
        templateId: TRANSFER_INSTRUCTION_INTERFACE_ID,
        contractId: 'cid-instr',
        choice: 'TransferInstruction_Accept',
        choiceArgument: accept.choiceArgument,
      },
    });
  });
});
