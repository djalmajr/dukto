/** How long a finger rests on a card before it moves the card. */
const HOLD_MS = 400;
/** A finger that moves farther than this is scrolling. */
const SLOP_PX = 10;

interface Finger {
  pointerId: number;
  clientX: number;
  clientY: number;
}

/**
 * A mouse drags at once. A finger also scrolls the list with the same movement, so it drags only
 * after it rests on the card.
 */
export function createHold(onHold: (finger: Finger) => void, holdMs = HOLD_MS) {
  let finger: Finger | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const cancel = () => {
    clearTimeout(timer);
    finger = undefined;
  };
  return {
    cancel,
    down(event: Finger) {
      cancel();
      const { clientX, clientY, pointerId } = event;
      finger = { clientX, clientY, pointerId };
      timer = setTimeout(() => {
        const held = finger;
        finger = undefined;
        if (held) onHold(held);
      }, holdMs);
    },
    move(event: Finger) {
      if (finger?.pointerId !== event.pointerId) return;
      const distance = Math.hypot(event.clientX - finger.clientX, event.clientY - finger.clientY);
      if (distance > SLOP_PX) cancel();
    },
    up(event: Pick<Finger, "pointerId">) {
      if (finger?.pointerId === event.pointerId) cancel();
    },
  };
}
