/**
 * Needs LocalNet. Skips when the Ledger is unreachable unless `CANTON_CIP56_REQUIRE_LOCALNET=1`,
 * which `npm run localnet:cip56-transfer` sets.
 */

import { isSpliceTestTokenV2DarPresent, runCip56TransferSmoke } from '../../../src/testing';

const LEDGER_URL = process.env['FAIRMINT_TEST_LEDGER_API_URL'] ?? 'http://localhost:3975';
const PACKAGE_ROOT = process.cwd();
const REQUIRE_LOCALNET = process.env['CANTON_CIP56_REQUIRE_LOCALNET'] === '1';

async function isLedgerReachable(): Promise<boolean> {
  try {
    const response = await fetch(`${LEDGER_URL.replace(/\/$/, '')}/v2/version`, {
      signal: AbortSignal.timeout(2_000),
    });
    // An oauth2 Ledger returns 401 without a token.
    return response.ok || response.status === 401;
  } catch {
    return false;
  }
}

describe('CIP-56 / CIP-112 Splice TestTokenV2 LocalNet transfer', (): void => {
  it('runs upload/vet/parties/mint/transfer/assert against LocalNet when Ledger is up', async (): Promise<void> => {
    const reachable = await isLedgerReachable();

    if (!reachable) {
      if (REQUIRE_LOCALNET) {
        throw new Error(
          `LocalNet Ledger not reachable at ${LEDGER_URL}/v2/version (CANTON_CIP56_REQUIRE_LOCALNET=1)`
        );
      }
      console.warn(
        `[skip] LocalNet Ledger not reachable at ${LEDGER_URL}; leaving upload/vet/parties/mint/transfer for Docker path`
      );
      return;
    }

    expect(isSpliceTestTokenV2DarPresent(PACKAGE_ROOT)).toBe(true);

    const result = await runCip56TransferSmoke({ packageRoot: PACKAGE_ROOT });

    expect(result.adminPartyId.length).toBeGreaterThan(0);
    expect(result.alicePartyId.length).toBeGreaterThan(0);
    expect(result.bobPartyId.length).toBeGreaterThan(0);
    expect(result.tokenRulesContractId.length).toBeGreaterThan(0);
    expect(result.aliceBalance).toBe('40');
    expect(result.bobBalance).toBe('10');
    expect(result.mintOfferContractId.length).toBeGreaterThan(0);
    expect(result.transferInstructionContractId.length).toBeGreaterThan(0);
  }, 300_000);
});
