import { createRoot } from "react-dom/client";
import { App } from "./App";

const dark = matchMedia("(prefers-color-scheme: dark)");
const applyTheme = () => {
  document.documentElement.classList.toggle("dark", dark.matches);
  document.documentElement.style.colorScheme = dark.matches ? "dark" : "light";
};
dark.addEventListener("change", applyTheme);
applyTheme();

createRoot(document.getElementById("root")!).render(<App />);
