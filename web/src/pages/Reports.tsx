import { useEffect, useState } from "react";
import { Choice, ReportTable } from "../ui/Bits.tsx";
import { useChain } from "../lib/chain.ts";
import { setLight } from "../lib/motion.ts";

const FILTERS = [["all", "All"], ["sealed", "Sealed"], ["public", "Public"], ["paid", "Paid"]] as const;

export function Reports() {
  const { programs, reports, loaded } = useChain();
  const [show, setShow] = useState<(typeof FILTERS)[number][0]>("all");
  useEffect(() => setLight("day"), []);
  const shown = [...reports].reverse().filter((r) =>
    show === "sealed" ? !r.opened_at : show === "public" ? r.opened_at : show === "paid" ? r.paid > 0n : true,
  );
  return (
    <div className="page">
      <h1>Reports</h1>
      <Choice label="Show" value={show} options={FILTERS} onChange={setShow} />
      {!loaded ? <p className="muted">Reading the ledger…</p>
        : shown.length ? <ReportTable reports={shown} programs={programs} />
        : <p className="muted">No reports match.</p>}
    </div>
  );
}
