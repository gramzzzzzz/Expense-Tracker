import { useSyncExternalStore } from "react";
const mq = () => matchMedia("(min-width: 960px)");
export const useDesktop = () => useSyncExternalStore((cb) => { const m = mq(); m.addEventListener("change", cb); return () => m.removeEventListener("change", cb); }, () => mq().matches);
