import { useEffect } from "react";
import { useChainPolling } from "./lib/chain.ts";
import { onLinkClick, usePath } from "./lib/router.ts";
import { FileReport } from "./pages/FileReport.tsx";
import { Home } from "./pages/Home.tsx";
import { NewProgram } from "./pages/NewProgram.tsx";
import { ProgramPage } from "./pages/Program.tsx";
import { Programs } from "./pages/Programs.tsx";
import { Proof } from "./pages/Proof.tsx";
import { ReportPage } from "./pages/Report.tsx";
import { Reports } from "./pages/Reports.tsx";
import { Shell } from "./ui/Shell.tsx";
import { setLight } from "./lib/motion.ts";

function route(path: string) {
  const [section, id] = path.split("/").filter(Boolean);
  const n = Number(id);
  const numbered = id !== undefined && Number.isInteger(n) && n >= 0;
  if (!section) return { title: "Bug reports with a deadline nobody can move", page: <Home /> };
  if (section === "reports" && !id) return { title: "Reports", page: <Reports /> };
  if (section === "reports" && numbered) return { title: `Report ${n}`, page: <ReportPage key={n} id={n} /> };
  if (section === "programs" && !id) return { title: "Programs", page: <Programs /> };
  if (section === "programs" && id === "new") return { title: "Start a program", page: <NewProgram /> };
  if (section === "programs" && numbered) return { title: `Program ${n}`, page: <ProgramPage key={n} id={n} /> };
  if (section === "file") return { title: "File a report", page: <FileReport program={numbered ? n : undefined} /> };
  if (section === "proof") return { title: "Proof", page: <Proof /> };
  return { title: "Not found", page: <NotFound /> };
}

function NotFound() {
  useEffect(() => setLight("day"), []);
  return (
    <div className="page narrow">
      <h1>There is nothing at this address</h1>
      <p><a href="/reports">See all reports</a></p>
    </div>
  );
}

export function App() {
  useChainPolling();
  const { title, page } = route(usePath());
  useEffect(() => void (document.title = `${title} · Dayward`), [title]);
  return <div onClick={onLinkClick}><Shell>{page}</Shell></div>;
}
