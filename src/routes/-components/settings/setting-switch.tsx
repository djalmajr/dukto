import { Show } from "solid-js";
import { Button } from "~/components/ui/button";
import { Switch, SwitchControl, SwitchDescription, SwitchLabel } from "~/components/ui/switch";
import { t } from "~/helpers/i18n";

export const settingTitleClass = "block text-[13px] leading-[18px] font-medium touch:text-sm";
export const settingDescriptionClass = "text-xs leading-[18px] text-muted-foreground";

interface SettingSwitchProps {
  title: string;
  description: string;
  /** `undefined` while the settings or the permission load. */
  checked: boolean | undefined;
  messageKey: string | null;
  pending: boolean;
  /** Opens the notification settings of the system. Only given while they are what blocks. */
  onOpenSystemSettings?: () => void;
  onChange: (enabled: boolean) => void;
}

export function SettingSwitch(props: SettingSwitchProps) {
  return (
    <div class="space-y-1.5">
      <Switch
        class="touch:min-h-11"
        checked={props.checked ?? false}
        disabled={props.checked === undefined}
        // A disabled input loses the keyboard focus, so a running change only blocks the switch.
        readOnly={props.pending}
        onChange={props.onChange}
      >
        <div class="min-w-0 flex-1">
          <SwitchLabel class={settingTitleClass}>{props.title}</SwitchLabel>
          <SwitchDescription class={settingDescriptionClass}>{props.description}</SwitchDescription>
        </div>
        <SwitchControl busy={props.pending} />
      </Switch>
      <Show when={props.messageKey}>
        {(key) => <output class="block text-xs text-error-foreground">{t(key())}</output>}
      </Show>
      <Show when={props.onOpenSystemSettings}>
        {(open) => (
          <Button variant="outline" class="w-full" onClick={() => open()()}>
            {t("openSystemSettings")}
          </Button>
        )}
      </Show>
    </div>
  );
}
