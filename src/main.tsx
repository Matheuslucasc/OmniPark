import { createRoot } from "react-dom/client";
import App from "./App.tsx";
import "./index.css";
import { recarregarParaNovaVersao } from "./lib/nova-versao";

// Saiu versão nova do site enquanto a aba estava aberta: o Vite avisa quando um
// arquivo antigo não pode mais ser carregado — recarrega para pegar a nova.
window.addEventListener("vite:preloadError", (evento) => {
  if (recarregarParaNovaVersao()) evento.preventDefault();
});

createRoot(document.getElementById("root")!).render(<App />);