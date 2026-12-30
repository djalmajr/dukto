/** Whether the usage question may show now. Higher dialogs come first. */
export function usageQuestionEligible(state: {
  ask: boolean | undefined;
  startupSettled: boolean;
  incomingRequest: boolean;
  updateDialog: boolean;
  routeDialog: boolean;
}): boolean {
  return (
    state.ask === true &&
    state.startupSettled &&
    !state.incomingRequest &&
    !state.updateDialog &&
    !state.routeDialog
  );
}
