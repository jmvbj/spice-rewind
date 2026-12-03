import { createRoot } from "react-dom/client";
import { CORE_VERSION } from "../core/index";

const el = document.getElementById("root");
if (el) {
  createRoot(el).render(<div>SPICE Rewind core {CORE_VERSION}</div>);
}
