import { RouterProvider, createRouter } from "@tanstack/solid-router";
import { render } from "solid-js/web";
import {
  isMobilePlatform,
  sendRequestsAsMessagesOnIos,
  trackKeyboardInset,
} from "./helpers/mobile-platform";
import { routeTree } from "./routeTree.gen";
import "./helpers/i18n";
import "./styles/index.css";

sendRequestsAsMessagesOnIos();
if (isMobilePlatform()) {
  document.documentElement.setAttribute("data-touch", "");
  trackKeyboardInset();
}

const router = createRouter({ routeTree });

declare module "@tanstack/solid-router" {
  interface Register {
    router: typeof router;
  }
}

const root = document.getElementById("root");
if (!root) throw new Error("Root element not found");

render(() => <RouterProvider router={router} />, root);
