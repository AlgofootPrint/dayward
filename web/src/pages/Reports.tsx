import { useState } from "react";
import type { Report } from "dayward";
import { Choice, LoadingRows, ReportTable } from "../ui/Bits.tsx";
import { useChain } from "../lib/chain.ts";
import { isTestRun } from "../lib/format.ts";

const FILTERS = [["all", "All"], ["sealed", "Sealed"], ["public", "Public"], ["paid", "Paid"], ["tests", "Test runs"]] as const;
type Filter = (typeof FILTERS)[number][0];

const MATCHES: Record<Filter, (r: Report) => boolean> = {
  all: () => true,
  sealed: (r) => !r.opened_at,
  public: (r) => !!r.opened_at,
  paid: (r) => r.paid > 0n,
  tests: () => true,
};

export function Reports() {
  const { programs, reports, loaded } = useChain();
  const [show, setShow] = useState<Filter>("all");
  const shown = [...reports].reverse().filter((r) => isTestRun(programs[r.program]) === (show === "tests") && MATCHES[show](r));
  return (
    <div className="page">
      <h1>Reports</h1>
      <Choice label="Show" value={show} options={FILTERS} onChange={setShow} />
      {!loaded ? <LoadingRows />
        : shown.length ? <ReportTable reports={shown} programs={programs} />
        : <p className="muted">No reports match.</p>}
    </div>
  );
}
