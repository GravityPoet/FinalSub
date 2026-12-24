import { useEffect, useState } from "react";
import { Laptop, Moon, Sun } from "lucide-react";
import { Row } from "../../components/ui/Field";
import { Select } from "../../components/ui/Input";
import { Segmented } from "../../components/ui/Segmented";
import { Switch } from "../../components/ui/Switch";
import { useI18n } from "../../lib/i18n";
import { getPowerSaveStatus, type PowerSaveStatus } from "../../lib/tauri";
import { useTheme } from "../../lib/theme";
import { UpdateRow } from "./UpdateRow";
import type { PaneProps } from "./useAppSettings";

interface GeneralPaneProps extends PaneProps {
  version: string;
  firstPower: PowerSaveStatus | null;
}

export function GeneralPane({ settings, change, version, firstPower }: GeneralPaneProps) {
  const { t } = useI18n();
  const { theme, setTheme } = useTheme();
  const [power, setPower] = useState(firstPower);

  useEffect(() => {
    const read = () => { getPowerSaveStatus().then(setPower).catch(console.error); };
    const timer = window.setInterval(read, 2000);
    return () => window.clearInterval(timer);
  }, []);

  const awake = settings.prevent_sleep_during_tasks && power?.last_error
    ? t("settings.awakeError")
    : power?.active ? t("settings.awakeActive", { count: power.active_count }) : "";

  return (
    <>
      <section>
        <h3 className="list-title">{t("settings.look")}</h3>
        <div className="list-group">
          <Row title={t("settings.theme")}>
            <Segmented
              label={t("settings.theme")}
              value={theme}
              onChange={setTheme}
              options={[
                { value: "light", label: t("settings.themeLight"), icon: <Sun size={14} /> },
                { value: "dark", label: t("settings.themeDark"), icon: <Moon size={14} /> },
                { value: "system", label: t("settings.themeSystem"), icon: <Laptop size={14} /> },
              ]}
            />
          </Row>
          <Row title={t("settings.langLabel")}>
            <Select
              aria-label={t("settings.langLabel")}
              className="!w-40"
              value={settings.language_auto ? "system" : settings.language}
              onChange={(event) => change(event.target.value === "system" ? { language_auto: true } : { language_auto: false, language: event.target.value })}
            >
              <option value="system">{t("settings.languageSystem")}</option>
              <option value="zh">简体中文</option>
              <option value="en">English</option>
              <option value="ja">日本語</option>
            </Select>
          </Row>
        </div>
      </section>
      <section>
        <h3 className="list-title">{t("settings.running")}</h3>
        <div className="list-group">
          <Row
            title={t("settings.awake")}
            description={(
              <>
                {t("settings.awakeHint")}
                {awake && <span className={`block ${power?.last_error ? "text-warning" : "text-success"}`} role="status" data-testid="prevent-sleep-status">{awake}</span>}
              </>
            )}
          >
            <Switch
              label={t("settings.awake")}
              checked={settings.prevent_sleep_during_tasks}
              onChange={(on) => change({ prevent_sleep_during_tasks: on })}
              data-testid="prevent-sleep-toggle"
            />
          </Row>
        </div>
      </section>
      <section>
        <h3 className="list-title">{t("settings.updates")}</h3>
        <div className="list-group">
          <UpdateRow version={version} />
          <Row title={t("settings.autoCheck")}>
            <Switch label={t("settings.autoCheck")} checked={settings.check_update_on_startup} onChange={(on) => change({ check_update_on_startup: on })} />
          </Row>
          <Row title={t("settings.telemetry")} description={t("settings.telemetryHint")}>
            <Switch label={t("settings.telemetry")} checked={settings.enable_telemetry} onChange={(on) => change({ enable_telemetry: on })} />
          </Row>
        </div>
      </section>
    </>
  );
}
