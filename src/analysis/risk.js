// Position sizing and drawdown math for the Vault calculator (PLAN P3-02). Pure functions,
// no DOM, so the numbers can be unit-tested and the view only formats them.
//
// Fixed-fractional model: risk a fixed % of equity per trade and floor the contract count, so
// the planned loss never exceeds the budget.

export const DEFAULT_TICK = Object.freeze({ ES: 0.25, MES: 0.25, NQ: 0.25, MNQ: 0.25 });

/**
 * @param {{equity:number, riskPct:number, pointValue:number, stopPoints:number}} input
 * @returns {{maxRiskUsd:number, riskPerContractUsd:number, contracts:number,
 *            plannedRiskUsd:number, unusedUsd:number}}
 */
export function positionSize({ equity, riskPct, pointValue, stopPoints }) {
  const eq = Math.max(0, Number(equity) || 0);
  const pct = Math.max(0, Number(riskPct) || 0);
  const perPoint = Math.max(0, Number(pointValue) || 0);
  const stop = Math.max(0, Number(stopPoints) || 0);
  const maxRiskUsd = eq * (pct / 100);
  const riskPerContractUsd = stop * perPoint;
  const contracts = riskPerContractUsd > 0 ? Math.floor(maxRiskUsd / riskPerContractUsd) : 0;
  return {
    maxRiskUsd,
    riskPerContractUsd,
    contracts,
    plannedRiskUsd: contracts * riskPerContractUsd,
    unusedUsd: Math.max(0, maxRiskUsd - contracts * riskPerContractUsd),
  };
}

/**
 * Compounded drawdown of `losses` consecutive losses at `riskPct` each, and the gain needed to
 * get back to the starting equity.
 * @returns {{drawdownPct:number, recoveryPct:number}}
 */
export function streakDrawdown(riskPct, losses = 10) {
  const r = Math.max(0, Math.min(100, Number(riskPct) || 0)) / 100;
  const n = Math.max(1, Math.floor(Number(losses) || 10));
  const left = Math.pow(1 - r, n);
  const drawdownPct = (1 - left) * 100;
  const recoveryPct = left > 0 ? (drawdownPct / (left * 100)) * 100 : 100;
  return { drawdownPct, recoveryPct };
}

/** R multiple of a trade, rounded to 2 decimals; null when the risk is zero. */
export function rMultiple(entry, stop, exit) {
  const risk = Math.abs(Number(entry) - Number(stop));
  if (!(risk > 0)) return null;
  const dir = Number(exit) >= Number(entry) ? 1 : -1;
  return Math.round((dir * (Number(exit) - Number(entry)) / risk) * 100) / 100;
}
