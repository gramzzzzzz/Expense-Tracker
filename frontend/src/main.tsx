import { StrictMode, useState } from "react";
import { createRoot } from "react-dom/client";
import { registerSW } from "virtual:pwa-register";
import { App } from "./App";
import { applyTheme, watchSystemTheme } from "./theme";
import "./styles.css";

applyTheme();
watchSystemTheme();
// Ask the browser not to evict our offline data (design doc 6.6a). Best effort.
void navigator.storage?.persist?.();

let setReady: (v: boolean) => void = () => {};
const updateSW = registerSW({ onNeedRefresh: () => setReady(true) });

function Root() {
  const [ready, _set] = useState(false);
  setReady = _set;
  return <App updateReady={ready} applyUpdate={() => void updateSW(true)} />;
}

createRoot(document.getElementById("root")!).render(<StrictMode><Root /></StrictMode>);
