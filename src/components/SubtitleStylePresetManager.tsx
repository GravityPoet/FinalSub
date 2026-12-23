import { useEffect, useMemo, useState } from "react";
import { ArrowDown, ArrowUp, Check, Ellipsis, LoaderCircle, Plus, Trash2 } from "lucide-react";
import { useI18n } from "../lib/i18n";
import { assColorToCss, BUILT_IN_SUBTITLE_STYLE_PRESETS, subtitleStylesEqual } from "../lib/subtitleStyles";
import {
  deleteSubtitleStylePreset,
  listSubtitleStylePresets,
  reorderSubtitleStylePresets,
  saveSubtitleStylePreset,
  type SubtitleStyle,
  type SubtitleStylePreset,
} from "../lib/tauri";
import { ActionMenu } from "./ui/ActionMenu";
import { Button } from "./ui/Button";
import { Field } from "./ui/Field";
import { Input } from "./ui/Input";
import { Modal } from "./ui/Modal";
import { Notice } from "./ui/Notice";
import { useToast } from "./ui/Toast";

const MAX_PRESETS = 64;

interface SubtitleStylePresetManagerProps {
  currentStyle: SubtitleStyle;
  activePresetId: string | null;
  disabled?: boolean;
  onApply: (style: SubtitleStyle, presetId: string) => void;
  onActivePresetRemoved: () => void;
}

type PresetDialog = { mode: "save" } | { mode: "delete"; preset: SubtitleStylePreset };

function Swatch({ style, name, selected, disabled, onClick, testId }: {
  style: SubtitleStyle;
  name: string;
  selected: boolean;
  disabled: boolean;
  onClick: () => void;
  testId?: string;
}) {
  const { t } = useI18n();
  const size = Math.min(19, Math.max(12, style.font_size * 0.55));
  const scale = size / style.font_size;
  return (
    <button type="button" className="style-swatch" aria-pressed={selected} disabled={disabled} onClick={onClick} title={name} data-testid={testId}>
      <span className="style-swatch-screen">
        <span
          style={{
            fontFamily: `"${style.font_name}", "PingFang SC", sans-serif`,
            fontSize: size,
            color: assColorToCss(style.font_color),
            WebkitTextStroke: style.outline_width ? `${style.outline_width * scale * 2}px ${assColorToCss(style.outline_color)}` : undefined,
            paintOrder: "stroke fill",
            textShadow: style.shadow && !style.opaque_background ? `${style.shadow}px ${style.shadow}px 0 #000` : undefined,
            background: style.opaque_background ? assColorToCss(style.background_color) : undefined,
          }}
        >
          {t("merge.styleSample")}
        </span>
      </span>
      <span className="truncate">{name}</span>
    </button>
  );
}

export function SubtitleStylePresetManager({ currentStyle, activePresetId, disabled = false, onApply, onActivePresetRemoved }: SubtitleStylePresetManagerProps) {
  const { t } = useI18n();
  const { showToast } = useToast();
  const [presets, setPresets] = useState<SubtitleStylePreset[]>([]);
  const [loadError, setLoadError] = useState("");
  const [busy, setBusy] = useState(false);
  const [dialog, setDialog] = useState<PresetDialog | null>(null);
  const [dialogError, setDialogError] = useState("");
  const [presetName, setPresetName] = useState("");

  useEffect(() => {
    let active = true;
    listSubtitleStylePresets()
      .then((loaded) => { if (active) setPresets(loaded); })
      .catch((reason) => { if (active) setLoadError(String(reason)); });
    return () => { active = false; };
  }, []);

  const activePreset = useMemo(() => presets.find((preset) => preset.id === activePresetId), [activePresetId, presets]);
  const isSaved = [...BUILT_IN_SUBTITLE_STYLE_PRESETS, ...presets].some((preset) => subtitleStylesEqual(preset.style, currentStyle));
  const isSelected = (preset: { id: string; style: SubtitleStyle }) => activePresetId === preset.id && subtitleStylesEqual(currentStyle, preset.style);

  const run = async (action: () => Promise<void>, onError: (message: string) => void = (message) => showToast("error", message)) => {
    setBusy(true);
    try {
      await action();
    } catch (reason) {
      onError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  };

  const openDialog = (next: PresetDialog) => {
    setPresetName("");
    setDialogError("");
    setDialog(next);
  };

  const save = () => {
    const name = presetName.trim();
    if (!name) return;
    if (presets.some((preset) => preset.name.trim().toLocaleLowerCase() === name.toLocaleLowerCase())) {
      setDialogError(t("merge.stylePresetDuplicate"));
      return;
    }
    void run(async () => {
      const saved = await saveSubtitleStylePreset({ name, style: currentStyle });
      setPresets((current) => [...current, saved]);
      onApply(saved.style, saved.id);
      setDialog(null);
      showToast("success", t("merge.stylePresetSaved", { name: saved.name }));
    }, setDialogError);
  };

  const update = (preset: SubtitleStylePreset) => void run(async () => {
    const updated = await saveSubtitleStylePreset({ id: preset.id, name: preset.name, style: currentStyle });
    setPresets((current) => current.map((item) => item.id === updated.id ? updated : item));
    onApply(updated.style, updated.id);
    showToast("success", t("merge.stylePresetUpdated", { name: updated.name }));
  });

  const move = (index: number, offset: -1 | 1) => {
    const next = [...presets];
    [next[index], next[index + offset]] = [next[index + offset], next[index]];
    setPresets(next);
    void run(async () => setPresets(await reorderSubtitleStylePresets(next.map((preset) => preset.id))), (message) => {
      setPresets(presets);
      showToast("error", message);
    });
  };

  const remove = (preset: SubtitleStylePreset) => void run(async () => {
    await deleteSubtitleStylePreset(preset.id);
    setPresets((current) => current.filter((item) => item.id !== preset.id));
    if (activePresetId === preset.id) onActivePresetRemoved();
    setDialog(null);
    showToast("success", t("merge.stylePresetDeleted", { name: preset.name }));
  }, setDialogError);

  return (
    <div data-testid="subtitle-style-presets" className="flex flex-col gap-3">
      <div className="grid grid-cols-[repeat(auto-fill,minmax(80px,1fr))] gap-2">
        {BUILT_IN_SUBTITLE_STYLE_PRESETS.map((preset) => (
          <Swatch
            key={preset.id}
            style={preset.style}
            name={t(preset.nameKey)}
            selected={isSelected(preset)}
            disabled={disabled}
            onClick={() => onApply(preset.style, preset.id)}
            testId={`style-preset-${preset.id.replace(":", "-")}`}
          />
        ))}
        {presets.map((preset, index) => (
          <div key={preset.id} className="style-swatch-own" data-testid="style-preset-user-row" data-preset-name={preset.name}>
            <Swatch style={preset.style} name={preset.name} selected={isSelected(preset)} disabled={disabled} onClick={() => onApply(preset.style, preset.id)} />
            <div className="style-swatch-menu">
              <ActionMenu
                variant="ghost"
                label={t("merge.manageStyle", { name: preset.name })}
                align={index % 3 === 0 ? "left" : "right"}
                className="btn-on-scene !h-6 !min-h-6 !w-6 !p-0"
                items={[
                  { label: t("merge.moveStyleUp"), icon: <ArrowUp size={14} />, action: () => move(index, -1), disabled: busy || index === 0 },
                  { label: t("merge.moveStyleDown"), icon: <ArrowDown size={14} />, action: () => move(index, 1), disabled: busy || index === presets.length - 1 },
                  { label: t("merge.deleteStylePreset"), icon: <Trash2 size={14} />, tone: "danger", separated: true, action: () => openDialog({ mode: "delete", preset }), disabled: busy },
                ]}
              >
                <Ellipsis size={14} />
              </ActionMenu>
            </div>
          </div>
        ))}
      </div>

      {loadError && <Notice tone="danger">{loadError}</Notice>}

      {!isSaved && (
        <div className="flex flex-wrap gap-2">
          {activePreset && (
            <Button size="sm" disabled={disabled || busy} onClick={() => update(activePreset)} data-testid="style-preset-update">
              <Check size={14} />
              <span className="max-w-40 truncate">{t("merge.updateStyle", { name: activePreset.name })}</span>
            </Button>
          )}
          <Button size="sm" disabled={disabled || busy || presets.length >= MAX_PRESETS} onClick={() => openDialog({ mode: "save" })} data-testid="style-preset-save">
            <Plus size={14} />
            {t("merge.saveStyle")}
          </Button>
        </div>
      )}

      <Modal
        open={dialog !== null}
        onClose={() => setDialog(null)}
        disableClose={busy}
        titleId="style-preset-dialog-title"
        title={t(dialog?.mode === "delete" ? "merge.deleteStyleTitle" : "merge.saveStyleTitle")}
        closeLabel={t("common.close")}
        footer={(
          <>
            <Button variant="ghost" disabled={busy} onClick={() => setDialog(null)}>{t("common.cancel")}</Button>
            <Button
              variant={dialog?.mode === "delete" ? "danger" : "primary"}
              disabled={busy || (dialog?.mode === "save" && !presetName.trim())}
              onClick={() => dialog?.mode === "delete" ? remove(dialog.preset) : save()}
              data-testid="style-preset-dialog-confirm"
            >
              {busy && <LoaderCircle size={14} className="animate-spin" />}
              {t(dialog?.mode === "delete" ? "common.delete" : "common.save")}
            </Button>
          </>
        )}
      >
        {dialog?.mode === "delete" ? (
          <p className="text-sm leading-6 text-text-secondary">{t("merge.deleteStyleDesc", { name: dialog.preset.name })}</p>
        ) : (
          <Field label={t("merge.stylePresetName")} htmlFor="style-preset-name">
            <Input
              id="style-preset-name"
              data-testid="style-preset-name"
              autoFocus
              maxLength={64}
              value={presetName}
              onChange={(event) => { setPresetName(event.target.value); setDialogError(""); }}
              onKeyDown={(event) => { if (event.key === "Enter" && !event.nativeEvent.isComposing && !busy) save(); }}
              placeholder={t("merge.stylePresetNamePlaceholder")}
            />
          </Field>
        )}
        {dialogError && <Notice tone="danger" className="mt-3">{dialogError}</Notice>}
      </Modal>
    </div>
  );
}
