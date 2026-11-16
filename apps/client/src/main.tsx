import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import { ToastContainer } from "react-toastify";
import "react-toastify/dist/ReactToastify.css";
import "./styles.css";

const root = document.getElementById("root");
if (!root) throw new Error("Client root element is missing");

createRoot(root).render(
  <StrictMode>
    <App />
    <ToastContainer
      position="bottom-right"
      toastClassName="font-sans! text-[13px]! border border-[#e0e5dd] rounded-[7px]! shadow-[0_4px_18px_#253f2c12]!"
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
