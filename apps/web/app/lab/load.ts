/** The hand-gesture code, loaded from one place only (the app fetches it in the background; the lab uses the same loader). */
export const loadGestures = () => import("./gestures");
