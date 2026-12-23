import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowDown, ArrowUp, BookOpen, Copy, Download, Ellipsis, Plus, Search, Trash2, TriangleAlert, Upload } from "lucide-react";
import { PageToolbar } from "../../components/PageToolbar";
import { UnsavedMark } from "../../components/UnsavedGuard";
import { ActionMenu } from "../../components/ui/ActionMenu";
import { Button } from "../../components/ui/Button";
import { EmptyState } from "../../components/ui/EmptyState";
import { Input } from "../../components/ui/Input";
import { Notice } from "../../components/ui/Notice";
import { Switch } from "../../components/ui/Switch";
import { useToast } from "../../components/ui/Toast";
import { createGlossaryId, mergeImportedEntries, moveGlossary, overriddenEntries, parseGlossaryEntries, serializeGlossaryEntries } from "../../lib/glossary";
import { useI18n } from "../../lib/i18n";
import { openDialog, readTextFilePath, saveDialog, writeTextFilePath, type TranslationGlossary } from "../../lib/tauri";
import { MAX_ENTRIES, MAX_GLOSSARIES, type GlossaryDrafts } from "./useGlossaryDrafts";

const PAGE_SIZE = 100;
const fileStem = (name: string) => name.trim().replace(/[\\/:*?"<>|]+/g, "-").replace(/\s+/g, " ") || "FinalSub-glossary";

interface GlossaryEditorProps {
  drafts: GlossaryDrafts;
  /** 当前翻译服务不认术语表时，写它的名字 */
  unsupportedBy?: string;
}

export function GlossaryEditor({ drafts, unsupportedBy }: GlossaryEditorProps) {
  const { t } = useI18n();
  const { showToast } = useToast();
  const { glossaries, active, dirty, saving, error, setError, update } = drafts;
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(PAGE_SIZE);
  const focusEntry = useRef<string | null>(null);
  const overridden = useMemo(() => active ? overriddenEntries(glossaries, active.id) : new Map<string, string>(), [active, glossaries]);

  useEffect(() => { setQuery(""); setLimit(PAGE_SIZE); }, [active?.id]);
  useEffect(() => {
    if (!focusEntry.current) return;
    document.getElementById(`term-${focusEntry.current}`)?.focus();
    focusEntry.current = null;
  });

  const patch = (next: Partial<TranslationGlossary>) => {
    if (active) update(glossaries.map((glossary) => glossary.id === active.id ? { ...glossary, ...next } : glossary));
  };
  const patchEntry = (id: string, next: Partial<TranslationGlossary["entries"][number]>) => {
    if (active) patch({ entries: active.entries.map((entry) => entry.id === id ? { ...entry, ...next } : entry) });
  };
  /** 新词加在最上面：一眼能看到，光标也直接落在那里 */
  const addEntry = () => {
    if (!active || active.entries.length >= MAX_ENTRIES) return;
    const id = createGlossaryId("entry");
    focusEntry.current = id;
    setQuery("");
    patch({ entries: [{ id, source: "", target: "", note: "" }, ...active.entries] });
  };

  const remove = () => {
    if (!active) return;
    const before = glossaries;
    update(glossaries.filter((glossary) => glossary.id !== active.id), "");
    showToast("info", t("translation.glossaryRemoved", { name: active.name }), { label: t("home.undoSource"), run: () => update(before, active.id) });
  };

  const importEntries = async () => {
    if (!active) return;
    setError("");
    try {
      const path = await openDialog({ multiple: false, directory: false, filters: [{ name: "CSV / TXT", extensions: ["csv", "txt"] }] });
      if (typeof path !== "string") return;
      const parsed = parseGlossaryEntries(await readTextFilePath(path), path.toLowerCase().endsWith(".csv") ? "csv" : "txt");
      if (parsed.length === 0) { setError(t("translation.glossaryImportEmpty")); return; }
      const merged = mergeImportedEntries(active.entries, parsed);
      patch({ entries: merged.entries.slice(0, MAX_ENTRIES) });
      showToast("success", t("translation.glossaryImportSuccess", { added: merged.added, updated: merged.updated }));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    }
  };

  const exportEntries = async () => {
    if (!active) return;
    setError("");
    try {
      const path = await saveDialog({ defaultPath: `${fileStem(active.name)}.csv`, filters: [{ name: "CSV", extensions: ["csv"] }] });
      if (!path) return;
      await writeTextFilePath(path, serializeGlossaryEntries(active.entries, "csv"));
      showToast("success", t("translation.glossaryExported"));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    }
  };

  const toolbar = (
    <PageToolbar route="/translation">
      {dirty && <UnsavedMark />}
      <Button
        size="sm"
        variant="primary"
        disabled={!dirty || saving}
        onClick={() => void drafts.save().then((saved) => { if (saved) showToast("success", t("translation.glossarySaved")); })}
      >
        {t("common.save")}
      </Button>
    </PageToolbar>
  );

  if (!active) {
    return (
      <>
        {toolbar}
        <section className="sheet split-detail" data-glass="sheet">
          <EmptyState
            className="flex-1"
            icon={<BookOpen size={26} strokeWidth={1.5} />}
            title={t("translation.glossaryEmpty")}
            description={t("translation.glossaryDesc")}
            action={<Button variant="primary" onClick={() => drafts.add()}><Plus size={14} />{t("translation.glossaryAdd")}</Button>}
          />
        </section>
      </>
    );
  }

  const needle = query.trim().toLowerCase();
  const matches = needle
    ? active.entries.filter((entry) => [entry.source, entry.target, entry.note].some((text) => text.toLowerCase().includes(needle)))
    : active.entries;
  const shown = matches.slice(0, limit);
  const position = glossaries.findIndex((glossary) => glossary.id === active.id);

  return (
    <>
      {toolbar}
      <section className="sheet split-detail" data-glass="sheet" aria-label={active.name}>
        <header className="inspector-head !gap-3">
          <Input
            id="translation-glossary-name"
            aria-label={t("translation.glossaryName")}
            className="quiet-input -ml-2.5 !w-auto min-w-0 flex-1 !text-[15px] font-semibold"
            value={active.name}
            maxLength={120}
            onChange={(event) => patch({ name: event.target.value })}
          />
          <span className="field-hint max-sm:hidden">{t(active.enabled ? "translation.glossaryOn" : "translation.glossaryOff")}</span>
          <Switch checked={active.enabled} label={t("translation.glossaryEnabled")} onChange={(enabled) => patch({ enabled })} />
          <ActionMenu
            label={t("translation.glossaryMore")}
            variant="ghost"
            className="!px-2"
            items={[
              { label: t("translation.glossaryMoveUp"), icon: <ArrowUp size={14} />, disabled: position <= 0, action: () => update(moveGlossary(glossaries, active.id, -1)) },
              { label: t("translation.glossaryMoveDown"), icon: <ArrowDown size={14} />, disabled: position >= glossaries.length - 1, action: () => update(moveGlossary(glossaries, active.id, 1)) },
              { label: t("translation.glossaryCopy"), icon: <Copy size={14} />, separated: true, disabled: glossaries.length >= MAX_GLOSSARIES, action: () => drafts.add(active) },
              { label: t("translation.glossaryExport"), icon: <Download size={14} />, disabled: active.entries.length === 0, action: () => void exportEntries() },
              { label: t("translation.glossaryDelete"), icon: <Trash2 size={14} />, tone: "danger", separated: true, action: remove },
            ]}
          >
            <Ellipsis size={16} />
          </ActionMenu>
        </header>

        <div className="flex flex-none flex-wrap items-center gap-2 border-b border-border-subtle px-4 py-2.5">
          <Input
            id="translation-glossary-description"
            aria-label={t("translation.glossaryDescription")}
            className="quiet-input !w-auto min-w-40 flex-1 -ml-2.5"
            value={active.description}
            maxLength={500}
            placeholder={t("translation.glossaryDescriptionPlaceholder")}
            onChange={(event) => patch({ description: event.target.value })}
          />
          {active.entries.length > 8 && (
            <div className="relative w-44">
              <Search size={14} className="pointer-events-none absolute left-2.5 top-[9px] text-text-tertiary" aria-hidden="true" />
              <Input
                type="search"
                className="pl-8"
                value={query}
                placeholder={t("translation.glossarySearch")}
                aria-label={t("translation.glossarySearch")}
                onChange={(event) => { setQuery(event.target.value); setLimit(PAGE_SIZE); }}
              />
            </div>
          )}
          <Button onClick={() => void importEntries()}><Upload size={14} />{t("translation.glossaryImport")}</Button>
          <Button disabled={active.entries.length >= MAX_ENTRIES} onClick={addEntry}><Plus size={14} />{t("translation.glossaryAddEntry")}</Button>
        </div>

        {(error || unsupportedBy || overridden.size > 0) && (
          <div className="flex-none space-y-2 px-4 pb-1 pt-3">
            {error && <Notice tone="danger">{error}</Notice>}
            {unsupportedBy && <Notice tone="warning">{t("translation.glossaryUnsupported", { name: unsupportedBy })}</Notice>}
            {overridden.size > 0 && <Notice tone="warning">{t("translation.glossaryConflictNotice", { count: overridden.size })}</Notice>}
          </div>
        )}
        {active.entries.length > 0 && (
          <div className="term-row term-head" aria-hidden="true">
            <span>{t("translation.glossarySource")}</span>
            <span>{t("translation.glossaryTarget")}</span>
            <span className="term-note">{t("translation.glossaryNote")}</span>
          </div>
        )}
        <div className="min-h-0 flex-1 overflow-y-auto">
          {active.entries.length === 0 ? (
            <EmptyState
              title={t("translation.glossaryEntriesEmpty")}
              description={t("translation.glossaryEntriesHint")}
              action={<Button onClick={addEntry}><Plus size={14} />{t("translation.glossaryAddEntry")}</Button>}
            />
          ) : (
            <div className="px-2 pb-6">
              {shown.map((entry) => {
                const winner = overridden.get(entry.id);
                return (
                  <div
                    key={entry.id}
                    className="term-row"
                    onKeyDown={(event) => {
                      if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
                      event.preventDefault();
                      addEntry();
                    }}
                  >
                    <div className="relative">
                      <Input
                        id={`term-${entry.id}`}
                        className={`quiet-input ${winner ? "pr-8" : ""}`}
                        value={entry.source}
                        maxLength={300}
                        placeholder={t("translation.glossarySource")}
                        aria-label={t("translation.glossarySource")}
                        onChange={(event) => patchEntry(entry.id, { source: event.target.value })}
                      />
                      {winner && (
                        <span className="absolute right-2.5 top-[9px] text-warning" title={t("translation.glossaryOverridden", { name: winner })}>
                          <TriangleAlert size={14} aria-label={t("translation.glossaryOverridden", { name: winner })} />
                        </span>
                      )}
                    </div>
                    <Input className="quiet-input" value={entry.target} maxLength={600} placeholder={t("translation.glossaryTarget")} aria-label={t("translation.glossaryTarget")} onChange={(event) => patchEntry(entry.id, { target: event.target.value })} />
                    <Input className="quiet-input term-note" value={entry.note} maxLength={1000} placeholder={t("translation.glossaryNotePlaceholder")} aria-label={t("translation.glossaryNote")} onChange={(event) => patchEntry(entry.id, { note: event.target.value })} />
                    <button
                      type="button"
                      className="toolbar-icon-btn term-remove"
                      aria-label={t("translation.glossaryDeleteEntry")}
                      title={t("translation.glossaryDeleteEntry")}
                      onClick={() => patch({ entries: active.entries.filter((item) => item.id !== entry.id) })}
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                );
              })}
              {needle && matches.length === 0 && <p className="px-3 py-8 text-center text-sm text-text-tertiary">{t("translation.glossaryNoMatch")}</p>}
              {matches.length > shown.length && (
                <div className="pt-3 text-center">
                  <Button onClick={() => setLimit(limit + PAGE_SIZE)}>{t("translation.glossaryShowMore", { count: matches.length - shown.length })}</Button>
                </div>
              )}
            </div>
          )}
        </div>
      </section>
    </>
  );
}
