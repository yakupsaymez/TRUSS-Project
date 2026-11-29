import { runEvre2P1Checks } from './live-e2e-evre2-p1-checks.mjs';
import { runEvre2P2Checks } from './live-e2e-evre2-p2-checks.mjs';
import { runEvre2P3Checks } from './live-e2e-evre2-p3-checks.mjs';
import { runEvre2P4Checks } from './live-e2e-evre2-p4-checks.mjs';
import { runEvre2P5Checks } from './live-e2e-evre2-p5-checks.mjs';
import { runEvre2P6Checks } from './live-e2e-evre2-p6-checks.mjs';
import { runEvre2P7Checks } from './live-e2e-evre2-p7-checks.mjs';
import { runEvre2P8Checks } from './live-e2e-evre2-p8-checks.mjs';
import { runEvre2P9Checks } from './live-e2e-evre2-p9-checks.mjs';

/**
 * EVRE 2 Canlı CDP + F5 Dağıtıcısı.
 * live-e2e-smoke.mjs tavanını (<= 293L) korumak için E2-P1..P9 paketleri buradan çağrılır.
 */
export async function runEvre2Checks(ctx) {
  const p1 = await runEvre2P1Checks(ctx);
  const p2 = await runEvre2P2Checks(ctx);
  const p3 = await runEvre2P3Checks(ctx);
  const p4 = await runEvre2P4Checks(ctx);
  const p5 = await runEvre2P5Checks(ctx);
  const p6 = await runEvre2P6Checks(ctx);
  const p7 = await runEvre2P7Checks(ctx);
  const p8 = await runEvre2P8Checks(ctx);
  const p9 = await runEvre2P9Checks(ctx);
  return { p1, p2, p3, p4, p5, p6, p7, p8, p9 };
}
