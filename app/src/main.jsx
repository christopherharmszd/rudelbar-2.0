import React from "react";
import { createRoot, hydrateRoot } from "react-dom/client";
import { App } from "./App.jsx";
import "./legal.css";
import "../../previews/brand-2026-11-08/fonts.css";
import "../../previews/brand-2026-11-08/style.css";
import "../../previews/brand-2026-11-08/gtm.css";
import "../../previews/brand-2026-11-08/brand.css";
import "../../previews/brand-2026-11-08/review-06.css";
import "../../previews/brand-2026-11-08/review-07.css";
import "../../previews/brand-2026-11-08/review-10.css";
import "../../previews/brand-2026-11-08/review-11.css";

const root = document.getElementById("root");
const app = <React.StrictMode><App /></React.StrictMode>;
if (root.hasChildNodes()) hydrateRoot(root, app);
else createRoot(root).render(app);
