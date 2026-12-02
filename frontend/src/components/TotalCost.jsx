import { useEffect, useState } from "react";
import { supabase } from "../lib/supabaseClient";
import { RATES_FROM, estimateCost, pounds } from "../utils/homeCosts";

// What a home would really cost the household: stamp duty, the deposit, the
// monthly mortgage and how it sits against their budget. Inputs come from
// Settings → Buying position (buyer_positions, migrations 015 and 036). It's
// an estimate, and every screen that shows it says so.

// The sums live in utils/homeCosts.js, shared with the public cost calculator
// page (/cost-of-buying-calculator). Re-exported for existing importers.
export {
  STAMP_DUTY,
  stampDuty,
  monthlyRepayment,
  DEFAULT_MORTGAGE_RATE,
  DEFAULT_MORTGAGE_TERM,
  isFirstTimeBuyer,
  estimateCost,
} from "../utils/homeCosts";

// The household's buying position, for cost estimates. null until loaded,
// {} when there isn't one (estimates then use the defaults).
export function useBuyerPosition() {
  const [position, setPosition] = useState(null);
  useEffect(() => {
    let live = true;
    // select("*") so this still works before migration 036 adds the columns.
    supabase
      .from("buyer_positions")
      .select("*")
      .maybeSingle()
      .then(({ data }) => {
        if (live) setPosition(data || {});
      });
    return () => {
      live = false;
    };
  }, []);
  return position;
}

// One line, "≈ £2,310/month · £22,500 stamp duty", which opens the breakdown.
function TotalCost({ price, position, onOpenSettings }) {
  const [open, setOpen] = useState(false);
  const cost = estimateCost(price, position);
  if (!cost) return null;

  const headline = cost.cash
    ? `≈ ${pounds(cost.stampDuty)} stamp duty · cash`
    : `≈ ${pounds(cost.monthly)}/month · ${pounds(cost.stampDuty)} stamp duty`;

  return (
    <div className="total-cost">
      <button
        type="button"
        className="total-cost-line"
        aria-expanded={open}
        onClick={(event) => {
          // Inside tiles and cards: don't also trigger them.
          event.stopPropagation();
          setOpen(!open);
        }}
      >
        <span>{headline}</span>
        <span className="total-cost-tag">Estimate {open ? "▴" : "▾"}</span>
      </button>

      {open && (
        <div className="total-cost-breakdown">
          <dl>
            <dt>Price</dt>
            <dd>{pounds(cost.price)}</dd>
            {!cost.cash && (
              <>
                <dt>Deposit{cost.depositAssumed ? " (assumed 10%)" : ""}</dt>
                <dd>{pounds(cost.deposit)}</dd>
                <dt>Mortgage</dt>
                <dd>{pounds(cost.loan)}</dd>
                <dt>
                  Monthly repayment ({cost.rate}%, {cost.term} years)
                </dt>
                <dd>{pounds(cost.monthly)}</dd>
              </>
            )}
            <dt>Stamp duty{cost.relief ? " (first-time buyer rates)" : ""}</dt>
            <dd>{pounds(cost.stampDuty)}</dd>
            <dt>Solicitor</dt>
            <dd>{pounds(cost.fees.solicitor)}</dd>
            <dt>Survey</dt>
            <dd>{pounds(cost.fees.survey)}</dd>
            {!cost.cash && (
              <>
                <dt>Mortgage fee</dt>
                <dd>{pounds(cost.fees.arrangement)}</dd>
              </>
            )}
            <dt>Searches</dt>
            <dd>{pounds(cost.fees.searches)}</dd>
            <dt>Removals</dt>
            <dd>{pounds(cost.fees.removals)}</dd>
            <dt className="total-cost-sum">Total cash needed</dt>
            <dd className="total-cost-sum">{pounds(cost.upfront)}</dd>
            {cost.budget && (
              <>
                <dt>Your budget</dt>
                <dd className={cost.overBudget > 0 ? "over" : "under"}>
                  {cost.overBudget > 0
                    ? `${pounds(cost.overBudget)} over`
                    : cost.overBudget === 0
                      ? "Exactly on budget"
                      : `${pounds(-cost.overBudget)} under`}
                </dd>
              </>
            )}
          </dl>
          <p className="muted small">
            An estimate: England stamp duty rates from {RATES_FROM}, a repayment mortgage, and{" "}
            {cost.feesOwn ? "your own fee estimates" : "typical fees"}.{" "}
            {onOpenSettings && (
              <button type="button" className="link-button" onClick={onOpenSettings}>
                Change your deposit, rate or fees
              </button>
            )}
          </p>
        </div>
      )}
    </div>
  );
}

export default TotalCost;
