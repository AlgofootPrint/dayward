import { Component, useEffect, useRef, type ReactNode } from "react";
import { useAnnouncements } from "./lib/alerts.ts";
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
  if (section === "file") return { title: "File a report", page: <FileReport key={id} program={numbered ? n : undefined} /> };
  if (section === "proof") return { title: "Proof", page: <Proof /> };
  return { title: "Not found", page: <NotFound /> };
}

function NotFound() {
  return (
    <div className="page narrow">
      <h1>There is nothing at this address</h1>
      <p><a href="/reports">See all reports</a></p>
    </div>
  );
}

export function App() {
  useChainPolling();
  const unread = useAnnouncements();
  const path = usePath();
  const { title, page } = route(path);
  useEffect(() => void (document.title = `${unread ? `(${unread}) ` : ""}${title} · Dayward`), [title, unread]);
  // A new page replaces the link that was focused, so move focus to the content.
  const shown = useRef(path);
  useEffect(() => {
    if (shown.current !== path) document.getElementById("main")?.focus({ preventScroll: true });
    shown.current = path;
  }, [path]);
  return (
    <div onClick={onLinkClick}>
      <Shell title={title}><Boundary key={path}>{page}</Boundary></Shell>
    </div>
  );
}

/** One broken page should not blank the whole site. */
class Boundary extends Component<{ children: ReactNode }> {
  override state = { failed: false };
  static getDerivedStateFromError = () => ({ failed: true });
  override render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="page narrow">
        <h1>This page stopped working</h1>
        <p>Nothing on the ledger has changed. <a href={location.pathname} target="_self">Reload the page</a></p>
      </div>
    );
  }
}
