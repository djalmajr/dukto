import { createSignal } from "solid-js";

/** What a screen reader says about a change that has no control of its own. */
const [announcement, announce] = createSignal("");

export { announce, announcement };
