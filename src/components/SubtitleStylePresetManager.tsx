import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ArrowDown, ArrowUp, Check, Ellipsis, LoaderCircle, Plus, Trash2 } from "lucide-react";
import { useI18n } from "../lib/i18n";
import { builtInStyle, BUILT_IN_SUBTITLE_STYLE_PRESETS, modernStyle, subtitleStylesEqual } from "../lib/subtitleStyles";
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
import { StyledLines } from "./SubtitlePreview";

const MAX_PRESETS = 64;

interface SubtitleStylePresetManagerProps {
  currentStyle: SubtitleStyle;
  /** 正在合成的是不是双语字幕，决定内置样式用哪个字号 */
  bilingual: boolean;
  /** 视频当前这一帧，垫在样式卡底下 */
  still: HTMLCanvasElement | null;
  activePresetId: string | null;
  disabled?: boolean;
  onApply: (style: SubtitleStyle, presetId: string) => void;
  onActivePresetRemoved: () => void;
}

type PresetDialog = { mode: "save" } | { mode: "delete"; preset: SubtitleStylePreset };

/** 把画面里字幕所在的那一半裁下来垫在卡片底下，样式配不配这个视频一眼就知道。 */
function Backdrop({ still, alignment }: { still: HTMLCanvasElement; alignment: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const scale = Math.max(canvas.width / still.width, (2 * canvas.height) / still.height);
    const [width, height] = [canvas.width / scale, canvas.height / scale];
    const top = alignment >= 7 ? 0 : alignment >= 4 ? (still.height - height) / 2 : still.height - height;
    canvas.getContext("2d")?.drawImage(still, (still.width - width) / 2, top, width, height, 0, 0, canvas.width, canvas.height);
  }, [still, alignment]);
  return <canvas ref={ref} width={192} height={116} aria-hidden="true" />;
}

function Swatch({ style, bilingual, still, name, hint = name, selected, disabled, onClick, testId }: {
  style: SubtitleStyle;
  bilingual: boolean;
  still: HTMLCanvasElement | null;
  name: string;
  hint?: string;
  selected: boolean;
  disabled: boolean;
  onClick: () => void;
  testId?: string;
}) {
  const { t } = useI18n();
  // 按同一个倍数缩小，字大字小才比得出来；自己调的特大字再缩到放得下
  const height = style.font_size * (bilingual ? 1 + style.latin_scale / 100 : 1) + style.line_gap;
  const scale = Math.min(0.4, 46 / height);
  return (
    <button type="button" className="style-swatch" aria-pressed={selected} disabled={disabled} onClick={onClick} title={hint} data-testid={testId}>
      <span className="style-swatch-screen">
        {still && <Backdrop still={still} alignment={style.alignment} />}
        <StyledLines
          style={style}
          lines={bilingual ? ["Subtitle", "字幕"] : [t("merge.styleSample")]}
          bilingual={bilingual}
          unit={(value) => `${(value * scale).toFixed(2)}px`}
        />
      </span>
      <span className="truncate">{name}</span>
    </button>
  );
}

export function SubtitleStylePresetManager({ currentStyle, bilingual, still, activePresetId, disabled = false, onApply, onActivePresetRemoved }: SubtitleStylePresetManagerProps) {
  const { t } = useI18n();
  const { showToast } = useToast();
  const [saved, setPresets] = useState<SubtitleStylePreset[]>([]);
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

  const presets = saved.map((preset) => ({ ...preset, style: modernStyle(preset.style, bilingual) }));
  const builtIns = BUILT_IN_SUBTITLE_STYLE_PRESETS.map((preset) => ({ ...preset, style: builtInStyle(preset, bilingual) }));
  const activePreset = presets.find((preset) => preset.id === activePresetId);
  const isSaved = [...builtIns, ...presets].some((preset) => subtitleStylesEqual(preset.style, currentStyle));
  const isSelected = (preset: { id: string; style: SubtitleStyle }) => activePresetId === preset.id && subtitleStylesEqual(currentStyle, preset.style);
  const chosen = builtIns.find(isSelected);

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
    const next = [...saved];
    [next[index], next[index + offset]] = [next[index + offset], next[index]];
    setPresets(next);
    void run(async () => setPresets(await reorderSubtitleStylePresets(next.map((preset) => preset.id))), (message) => {
      setPresets(saved);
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
        {builtIns.map((preset) => (
          <Swatch
            key={preset.id}
            style={preset.style}
            bilingual={bilingual}
            still={still}
            name={t(preset.nameKey)}
            hint={t(preset.hintKey)}
            selected={isSelected(preset)}
            disabled={disabled}
            onClick={() => onApply(preset.style, preset.id)}
            testId={`style-preset-${preset.id.replace(":", "-")}`}
          />
        ))}
        {presets.map((preset, index) => (
          <div key={preset.id} className="style-swatch-own" data-testid="style-preset-user-row" data-preset-name={preset.name}>
            <Swatch style={preset.style} bilingual={bilingual} still={still} name={preset.name} selected={isSelected(preset)} disabled={disabled} onClick={() => onApply(preset.style, preset.id)} />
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

      {chosen && <p className="field-hint" data-testid="style-preset-hint">{t(chosen.hintKey)}</p>}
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
