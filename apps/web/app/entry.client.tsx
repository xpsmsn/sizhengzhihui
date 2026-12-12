import { startTransition, StrictMode } from "react";
import { hydrateRoot } from "react-dom/client";
import { HydratedRouter } from "react-router/dom";
import { createRenderErrorHandler } from "./lib/render-recovery";

const documentRelease = document.querySelector('meta[name="aihot-release"]')?.getAttribute("content") ?? null;
const onError = createRenderErrorHandler(documentRelease);

startTransition(() => {
  hydrateRoot(
    document,
    <StrictMode><HydratedRouter /></StrictMode>,
    { onCaughtError: onError },
  );
});
