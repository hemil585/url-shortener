import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import NotFound from "./components/NotFound";
import { ToastContainer } from "react-toastify";
import "react-toastify/dist/ReactToastify.css";
import "./styles.css";

const root = document.getElementById("root");
if (!root) throw new Error("Client root element is missing");

const missingShortLink =
  document.documentElement.dataset.shortLinkStatus === "404";

if (missingShortLink) document.title = "Link not found — Shortlist";

createRoot(root).render(
  <StrictMode>
    {missingShortLink ? <NotFound /> : <App />}
    <ToastContainer
      position="bottom-right"
      className="max-sm:bottom-[calc(1.5rem+env(safe-area-inset-bottom))]! max-sm:left-[max(1rem,env(safe-area-inset-left))]! max-sm:right-[max(1rem,env(safe-area-inset-right))]! max-sm:w-auto! max-sm:gap-3"
      toastClassName="max-sm:w-full! max-sm:mb-0! max-sm:text-sm! font-sans! text-[13px]! border border-[#e0e5dd] rounded-[7px]! shadow-[0_4px_18px_#253f2c12]!"
      autoClose={4500}
      limit={3}
      hideProgressBar
      closeOnClick
      pauseOnHover
      pauseOnFocusLoss
      draggable={false}
    />
  </StrictMode>,
);
