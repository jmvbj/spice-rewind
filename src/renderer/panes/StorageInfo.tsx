import { useStrings } from "../i18n";
import { SettingsGroup } from "./SettingsGroup";

/** Desktop settings section: where the snapshot store shared by all watched folders lives. */
export function StorageInfo({ dir }: { dir: string | null }) {
  const S = useStrings();
  if (!dir) return null;
  return (
    <SettingsGroup title={S.settings.storage}>
      <p className="dim">{S.settings.storageHint}</p>
      <label className="field">
        <input type="text" readOnly value={dir} aria-label={S.settings.storage} onFocus={(e) => e.currentTarget.select()} />
      </label>
    </SettingsGroup>
  );
}