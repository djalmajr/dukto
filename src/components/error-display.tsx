import { Button } from "~/components/ui/button";
import { t } from "~/helpers/i18n";
import CarbonClose from "~icons/carbon/close";
import CarbonWarningAlt from "~icons/carbon/warning-alt";

interface ErrorDisplayProps {
  message: string;
  onDismiss?: () => void;
}

function ErrorDisplay(props: ErrorDisplayProps) {
  return (
    <div
      role="alert"
      class="flex items-start gap-3 rounded-lg bg-error p-3 text-xs leading-[18px] text-error-foreground"
    >
      <CarbonWarningAlt aria-hidden="true" class="mt-px size-4 shrink-0" />
      <p class="min-w-0 flex-1 break-words">{props.message}</p>
      {props.onDismiss && (
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={t("dismissError")}
          class="-m-1.5 text-error-foreground hover:bg-error-foreground/10 hover:text-error-foreground"
          onClick={props.onDismiss}
        >
          <CarbonClose aria-hidden="true" />
        </Button>
      )}
    </div>
  );
}

export default ErrorDisplay;
