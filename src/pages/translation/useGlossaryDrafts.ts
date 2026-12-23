import { useMemo, useState } from "react";
import { createGlossaryId, normalizeGlossaryOrder } from "../../lib/glossary";
import { useI18n } from "../../lib/i18n";
import { getSettings, saveSettingsCmd, type Settings, type TranslationGlossary } from "../../lib/tauri";

export const MAX_GLOSSARIES = 64;
export const MAX_ENTRIES = 10_000;

/** 术语表的草稿：左边列表和右边编辑器看的是同一份，点保存才写进设置。 */
export function useGlossaryDrafts(settings: Settings | null, onSaved: (settings: Settings) => void) {
  const { t } = useI18n();
  const saved = useMemo(() => normalizeGlossaryOrder(settings?.translation_glossaries ?? []), [settings?.translation_glossaries]);
  /** null 表示还没动过 */
  const [drafts, setDrafts] = useState<TranslationGlossary[] | null>(null);
  const [selected, setSelected] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const glossaries = drafts ?? saved;
  const active = glossaries.find((glossary) => glossary.id === selected) ?? glossaries[0] ?? null;

  const update = (next: TranslationGlossary[], select?: string) => {
    setDrafts(normalizeGlossaryOrder(next));
    setError("");
    if (select !== undefined) setSelected(select);
  };

  const add = (from?: TranslationGlossary) => {
    if (glossaries.length >= MAX_GLOSSARIES) return;
    const id = createGlossaryId("glossary");
    update([...glossaries, from ? {
      ...from,
      id,
      name: `${from.name}${t("translation.glossaryCopySuffix")}`,
      order: glossaries.length,
      entries: from.entries.map((entry) => ({ ...entry, id: createGlossaryId("entry") })),
    } : {
      id,
      name: t("translation.glossaryNewName", { count: glossaries.length + 1 }),
      description: "",
      enabled: true,
      order: glossaries.length,
      entries: [],
    }], id);
  };

  const save = async (): Promise<boolean> => {
    if (!drafts) return true;
    const cleaned = drafts.map((glossary) => ({
      ...glossary,
      name: glossary.name.trim(),
      description: glossary.description.trim(),
      entries: glossary.entries
        .map((entry) => ({ ...entry, source: entry.source.trim(), target: entry.target.trim(), note: entry.note.trim() }))
        .filter((entry) => entry.source || entry.target || entry.note),
    }));
    // 有问题的那张表先翻到前面来，错误才对得上
    const unnamed = cleaned.find((glossary) => !glossary.name);
    if (unnamed) { setSelected(unnamed.id); setError(t("translation.glossaryNameRequired")); return false; }
    const incomplete = cleaned.find((glossary) => glossary.entries.some((entry) => !entry.source || !entry.target));
    if (incomplete) { setSelected(incomplete.id); setError(t("translation.glossaryEntryIncomplete")); return false; }
    setSaving(true);
    setError("");
    try {
      onSaved(await saveSettingsCmd({ ...(await getSettings()), translation_glossaries: cleaned }));
      setDrafts(null);
      return true;
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
      return false;
    } finally {
      setSaving(false);
    }
  };

  return {
    glossaries,
    active,
    dirty: drafts !== null,
    saving,
    error,
    setError,
    select: setSelected,
    update,
    add,
    save,
    reset: () => { setDrafts(null); setError(""); },
  };
}

export type GlossaryDrafts = ReturnType<typeof useGlossaryDrafts>;
