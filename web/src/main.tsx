import "@fontsource-variable/anybody/standard.css";
import "@fontsource-variable/hanken-grotesk";
import "@fontsource-variable/martian-mono";
import "./styles.css";
import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";

createRoot(document.getElementById("root")!).render(<App />);
