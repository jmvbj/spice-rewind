import { createRoot } from "react-dom/client";
import { App } from "../renderer/App";
import versionA from "./samples/versionA.net?raw";
import versionB from "./samples/versionB.net?raw";

const DEMO_SAMPLES = {
  caption: "RP2354A + AXP173 board — rev B removed R13 (4.7k pull-up on IO1/SCL)",
  old: { name: "versionA.net", text: versionA },
  new: { name: "versionB.net", text: versionB },
};

const el = document.getElementById("root");
if (el) {
  createRoot(el).render(<App demo={DEMO_SAMPLES} />);
}
