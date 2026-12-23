import { useState, useCallback, useEffect, useMemo, type ReactNode } from 'react';
import {
  Clock,
  Combine,
  Languages,
  LoaderCircle,
  Redo2,
  Search,
  Sparkles,
  Split,
  Undo2,
  WandSparkles,
} from 'lucide-react';
import type { Subtitle } from '../useStandaloneSubtitles';
import BatchAiOptimizeDialog from './BatchAiOptimizeDialog';
import { getSettings, listTranslationProviders, optimizeSubtitlePrompt } from '../../../lib/tauri';
import {
  msToTime,
  resolveInclusiveMergeRange,
  shiftSubtitleRange,
  timeToMs,
} from '../../../lib/subtitleTime';
import { useToast } from '../../../components/ui/Toast';
import { useI18n } from '../../../lib/i18n';
import { ActionMenu } from '../../../components/ui/ActionMenu';
import { Button } from '../../../components/ui/Button';
import { Field } from '../../../components/ui/Field';
import { Input, Select, Textarea } from '../../../components/ui/Input';
import { Notice } from '../../../components/ui/Notice';
import { Segmented } from '../../../components/ui/Segmented';

type ToolId = 'search' | 'shift' | 'merge' | 'split' | 'polish';

/** 时间默认按文字比例分，念起来最接近真实节奏 */
const percentAt = (position: number, length: number) => Math.min(90, Math.max(10, Math.round((position / Math.max(length, 1)) * 100)));

interface SubtitleEditToolbarProps {
  subtitles: Subtitle[];
  onSubtitlesChange: (subtitles: Subtitle[]) => void;
  onUndo: () => void;
  onRedo: () => void;
  canUndo: boolean;
  canRedo: boolean;
  currentSubtitleIndex: number;
  onMergeSubtitles: (startIndex: number, endIndex: number) => void;
  onSplitSubtitle: (
    index: number,
    splitPoint: number,
    splitTime?: number,
  ) => void;
  shouldShowTranslation: boolean;
  getCursorPosition?: () => number;
  triggerAiOptimize?: boolean;
  triggerSplit?: boolean;
  onTriggerHandled?: () => void;
  /** 不涉及中文时不传，菜单也就不出现 */
  onConvert?: (config: string) => void;
  onLocate: (index: number) => void;
}

interface ToolProps {
  icon: ReactNode;
  label: string;
  open: boolean;
  disabled?: boolean;
  onToggle: () => void;
  width?: string;
  children: ReactNode;
}

function Tool({ icon, label, open, disabled, onToggle, width = 'w-72', children }: ToolProps) {
  return (
    <div className="relative" data-tool>
      <button
        type="button"
        onClick={onToggle}
        disabled={disabled}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label={label}
        title={label}
        className={`toolbar-icon-btn px-2 disabled:opacity-40 ${open ? 'toolbar-icon-btn-active' : ''}`}
      >
        {icon}
        <span className="tool-label">{label}</span>
      </button>
      {open && (
        <div role="dialog" aria-label={label} className={`tool-popover popover absolute left-0 top-full z-40 mt-1.5 flex max-w-[calc(100vw-2rem)] flex-col gap-3.5 p-4 ${width}`}>
          {children}
        </div>
      )}
    </div>
  );
}

export default function SubtitleEditToolbar({
  subtitles,
  onSubtitlesChange,
  onUndo,
  onRedo,
  canUndo,
  canRedo,
  currentSubtitleIndex,
  onMergeSubtitles,
  onSplitSubtitle,
  shouldShowTranslation,
  getCursorPosition,
  triggerAiOptimize,
  triggerSplit,
  onTriggerHandled,
  onConvert,
  onLocate,
}: SubtitleEditToolbarProps) {
  const { t } = useI18n();
  const { showToast } = useToast();
  const [tool, setTool] = useState<ToolId | null>(null);

  // 搜索替换状态
  const [searchText, setSearchText] = useState('');
  const [replaceText, setReplaceText] = useState('');
  const [searchTarget, setSearchTarget] = useState<'source' | 'target' | 'both'>('both');

  // 拆分对话框状态
  const [splitPosition, setSplitPosition] = useState(0);
  const [splitTimePercent, setSplitTimePercent] = useState(50);

  // 时间轴偏移状态
  const [timeOffset, setTimeOffset] = useState('0.5');
  const [offsetDirection, setOffsetDirection] = useState<'forward' | 'backward'>('forward');

  // 合并状态（1-based 闭区间字符串，避免清空变 NaN 及差一偏差）
  const [mergeStartInput, setMergeStartInput] = useState('1');
  const [mergeEndInput, setMergeEndInput] = useState('2');

  // AI 优化状态
  const [aiOptimizing, setAiOptimizing] = useState(false);
  const [optimizedText, setOptimizedText] = useState('');
  const [aiProviders, setAiProviders] = useState<any[]>([]);
  const [selectedProviderId, setSelectedProviderId] = useState('');
  const [showCustomPrompt, setShowCustomPrompt] = useState(false);
  const [customPrompt, setCustomPrompt] = useState('');
  const [isCustomPromptLoaded, setIsCustomPromptLoaded] = useState(false);

  // 批量 AI 优化状态
  const [showBatchOptimize, setShowBatchOptimize] = useState(false);

  const defaultOptimizePrompt = `You are a professional subtitle translator and proofreader.

Original text:
{{sourceText}}

Current translation:
{{targetText}}

Please improve the translation:
1. Accurately convey the meaning of the original.
2. Use natural and fluent target expressions.
3. Be appropriate for subtitle display.
4. Maintain the tone and style.

Only respond with the translated/improved text, nothing else.`;

  const PROMPT_CACHE_KEY = 'ai_optimize_custom_prompt';

  const matches = useMemo(() => {
    if (!searchText) return [];
    return subtitles.flatMap((sub, index) => [
      ...(searchTarget !== 'target' && sub.sourceContent?.includes(searchText) ? [index] : []),
      ...(searchTarget !== 'source' && shouldShowTranslation && sub.targetContent?.includes(searchText) ? [index] : []),
    ]);
  }, [searchText, searchTarget, subtitles, shouldShowTranslation]);
  const matchCount = matches.length;
  const goToNextMatch = () => {
    if (matches.length > 0) onLocate(matches.find((index) => index > currentSubtitleIndex) ?? matches[0]);
  };

  // 执行替换
  const handleReplace = useCallback(() => {
    if (!searchText) return;

    const newSubtitles = subtitles.map((sub) => {
      const newSub = { ...sub };
      if (searchTarget === 'source' || searchTarget === 'both') {
        if (newSub.sourceContent) {
          newSub.sourceContent = newSub.sourceContent.split(searchText).join(replaceText);
          newSub.content = newSub.sourceContent.split('\n');
        }
      }
      if (
        (searchTarget === 'target' || searchTarget === 'both') &&
        shouldShowTranslation
      ) {
        if (newSub.targetContent) {
          newSub.targetContent = newSub.targetContent.split(searchText).join(replaceText);
        }
      }
      return newSub;
    });

    onSubtitlesChange(newSubtitles);
    showToast('success', t('proofread.toolbar.replaceDone', { count: matchCount }));
    setTool(null);
    setSearchText('');
    setReplaceText('');
  }, [searchText, replaceText, searchTarget, subtitles, matchCount, onSubtitlesChange, shouldShowTranslation, showToast]);

  // 执行时间偏移（整型毫秒计算，杜绝 00:00:60,000 进位与零时长拒存）
  const handleTimeOffset = useCallback(() => {
    const parsedOffset = parseFloat(timeOffset);
    const offsetSeconds =
      parsedOffset * (offsetDirection === 'forward' ? 1 : -1);
    if (!Number.isFinite(offsetSeconds) || offsetSeconds === 0) return;
    const offsetMs = Math.round(offsetSeconds * 1000);

    const newSubtitles = subtitles.map((sub) => {
      const newSub = { ...sub };
      const times = sub.startEndTime.split(' --> ');
      if (times.length === 2) {
        const shifted = shiftSubtitleRange(
          timeToMs(times[0]),
          timeToMs(times[1]),
          offsetMs,
        );
        newSub.startEndTime = `${msToTime(shifted.startMs)} --> ${msToTime(shifted.endMs)}`;
        newSub.startTimeInSeconds = shifted.startMs / 1000;
        newSub.endTimeInSeconds = shifted.endMs / 1000;
      }
      return newSub;
    });

    onSubtitlesChange(newSubtitles);
    showToast('success', t('proofread.toolbar.timeOffsetDone'));
    setTool(null);
  }, [timeOffset, offsetDirection, subtitles, onSubtitlesChange, showToast, t]);

  // 执行合并（UI 为 1-based 闭区间 [start, end]，转换为 0-based [start, end)）
  const handleMerge = useCallback(() => {
    const start1 = Number.parseInt(mergeStartInput, 10);
    const end1 = Number.parseInt(mergeEndInput, 10);
    const range = resolveInclusiveMergeRange(start1, end1, subtitles.length);
    if (!range) {
      showToast('error', t('proofread.toolbar.invalidMergeRange'));
      return;
    }
    onMergeSubtitles(range.start, range.end);
    setTool(null);
  }, [mergeStartInput, mergeEndInput, subtitles.length, onMergeSubtitles, showToast, t]);

  // 加载 AI 服务商列表（默认选中用户在翻译设置中配置的 AI 服务商）
  const loadAiProviders = useCallback(async () => {
    try {
      const [providers, settings] = await Promise.all([
        listTranslationProviders(),
        getSettings().catch(() => null),
      ]);
      const aiOnly = providers.filter((p) => p.is_ai);
      setAiProviders(aiOnly);
      if (aiOnly.length > 0 && !selectedProviderId) {
        const preferred = settings?.translate_provider
          ? aiOnly.find((p) => p.id === settings.translate_provider)
          : undefined;
        setSelectedProviderId(preferred?.id ?? aiOnly[0].id);
      }
    } catch (error) {
      console.error('Failed to load AI providers:', error);
    }
  }, [selectedProviderId]);

  // 加载缓存的提示词
  const loadCachedPrompt = useCallback(() => {
    if (isCustomPromptLoaded) return;
    try {
      const cached = localStorage.getItem(PROMPT_CACHE_KEY);
      if (cached) {
        setCustomPrompt(cached);
        setShowCustomPrompt(true);
      } else {
        setCustomPrompt(defaultOptimizePrompt);
      }
      setIsCustomPromptLoaded(true);
    } catch {
      setCustomPrompt(defaultOptimizePrompt);
      setIsCustomPromptLoaded(true);
    }
  }, [isCustomPromptLoaded, defaultOptimizePrompt]);

  const handlePromptChange = useCallback((value: string) => {
    setCustomPrompt(value);
    try {
      if (value.trim() !== defaultOptimizePrompt.trim()) {
        localStorage.setItem(PROMPT_CACHE_KEY, value);
      } else {
        localStorage.removeItem(PROMPT_CACHE_KEY);
      }
    } catch {}
  }, [defaultOptimizePrompt]);

  const handleOpenAiOptimize = useCallback(() => {
    if (currentSubtitleIndex >= 0) {
      setOptimizedText('');
      loadAiProviders();
      loadCachedPrompt();
      setTool('polish');
    }
  }, [currentSubtitleIndex, loadAiProviders, loadCachedPrompt]);

  const handleOpenSplit = useCallback(() => {
    if (currentSubtitleIndex >= 0 && currentSubtitleIndex < subtitles.length) {
      const subtitle = subtitles[currentSubtitleIndex];
      const content = subtitle.sourceContent || '';
      const cursorPos = getCursorPosition
        ? getCursorPosition()
        : Math.floor(content.length / 2);
      const position = Math.max(1, Math.min(cursorPos || Math.floor(content.length / 2), content.length - 1));
      setSplitPosition(position);
      setSplitTimePercent(percentAt(position, content.length));
      setTool('split');
    }
  }, [currentSubtitleIndex, subtitles, getCursorPosition]);

  useEffect(() => {
    if (triggerAiOptimize && currentSubtitleIndex >= 0) {
      handleOpenAiOptimize();
      onTriggerHandled?.();
    }
  }, [triggerAiOptimize, currentSubtitleIndex, handleOpenAiOptimize, onTriggerHandled]);

  useEffect(() => {
    if (triggerSplit && currentSubtitleIndex >= 0) {
      handleOpenSplit();
      onTriggerHandled?.();
    }
  }, [triggerSplit, currentSubtitleIndex, handleOpenSplit, onTriggerHandled]);

  // AI 优化单条字幕
  const handleAiOptimize = useCallback(async () => {
    if (currentSubtitleIndex < 0 || currentSubtitleIndex >= subtitles.length) return;

    const subtitle = subtitles[currentSubtitleIndex];
    const sourceText = subtitle.sourceContent || '';
    const targetText = subtitle.targetContent || '';

    if (aiProviders.length === 0) {
      showToast('error', t('proofread.toolbar.aiNotConfigured'));
      return;
    }

    setAiOptimizing(true);
    setOptimizedText('');

    try {
      const formattedPrompt = customPrompt
        .replace('{{sourceText}}', sourceText)
        .replace('{{targetText}}', targetText);

      const res = await optimizeSubtitlePrompt({
        provider: selectedProviderId,
        prompt: formattedPrompt,
        expect_json: false,
      });

      if (res.success && res.translated_text) {
        setOptimizedText(res.translated_text.trim());
      } else {
        showToast('error', res.error || t('proofread.toolbar.aiNoResult'));
      }
    } catch (error: any) {
      console.error('AI optimize error:', error);
      showToast('error', `${t('proofread.toolbar.aiRequestError')}: ${error.toString()}`);
    } finally {
      setAiOptimizing(false);
    }
  }, [currentSubtitleIndex, subtitles, aiProviders, selectedProviderId, customPrompt, showToast]);

  const handleAcceptOptimization = useCallback(() => {
    if (!optimizedText || currentSubtitleIndex < 0) return;

    const newSubtitles = [...subtitles];
    newSubtitles[currentSubtitleIndex] = {
      ...newSubtitles[currentSubtitleIndex],
      targetContent: optimizedText,
    };
    onSubtitlesChange(newSubtitles);
    setTool(null);
    setOptimizedText('');
  }, [optimizedText, currentSubtitleIndex, subtitles, onSubtitlesChange]);

  const handleApplyBatchOptimizations = useCallback(
    (optimizations: Array<{ index: number; targetContent: string }>) => {
      const newSubtitles = [...subtitles];
      optimizations.forEach(({ index, targetContent }) => {
        if (index >= 0 && index < newSubtitles.length) {
          newSubtitles[index] = {
            ...newSubtitles[index],
            targetContent,
          };
        }
      });
      onSubtitlesChange(newSubtitles);
    },
    [subtitles, onSubtitlesChange],
  );

  const handleOpenMergeDialog = () => {
    const start1 = Math.max(1, currentSubtitleIndex + 1);
    const end1 = Math.min(subtitles.length, start1 + 1);
    setMergeStartInput(String(start1));
    setMergeEndInput(String(Math.max(start1 + 1, end1)));
    setTool('merge');
  };

  const executeSplit = () => {
    if (currentSubtitleIndex < 0 || currentSubtitleIndex >= subtitles.length) return;
    const sub = subtitles[currentSubtitleIndex];
    const startTime = sub.startTimeInSeconds || 0;
    const endTime = sub.endTimeInSeconds || 0;
    const splitTime = startTime + (endTime - startTime) * (splitTimePercent / 100);

    onSplitSubtitle(currentSubtitleIndex, splitPosition, splitTime);
    setTool(null);
  };

  useEffect(() => {
    if (!tool) return;
    const outside = (event: PointerEvent) => {
      if (!(event.target as HTMLElement).closest?.('[data-tool]')) setTool(null);
    };
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') setTool(null); };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', escape);
    };
  }, [tool]);

  const toggle = (id: ToolId, open: () => void = () => setTool(id)) => () => (tool === id ? setTool(null) : open());
  const current = subtitles[currentSubtitleIndex];
  const currentText = current?.sourceContent ?? '';
  const divider = <span className="toolbar-divider mx-1" aria-hidden="true" />;

  return (
    <div className="editor-tool-row">
      <button type="button" onClick={onUndo} disabled={!canUndo} className="toolbar-icon-btn disabled:opacity-40" title={t('proofread.toolbar.undo')} aria-label={t('proofread.toolbar.undo')}>
        <Undo2 size={16} />
      </button>
      <button type="button" onClick={onRedo} disabled={!canRedo} className="toolbar-icon-btn disabled:opacity-40" title={t('proofread.toolbar.redo')} aria-label={t('proofread.toolbar.redo')}>
        <Redo2 size={16} />
      </button>
      {divider}

      <Tool icon={<Search size={15} />} label={t('proofread.toolbar.searchReplace')} open={tool === 'search'} onToggle={toggle('search')} width="w-80">
        <Field label={t('proofread.toolbar.findContent')} htmlFor="proofread-find" hint={searchText ? t('proofread.toolbar.matchCount', { count: matchCount }) : undefined}>
          <div className="flex gap-2">
            <Input
              id="proofread-find"
              autoFocus
              value={searchText}
              onChange={(event) => setSearchText(event.target.value)}
              onKeyDown={(event) => { if (event.key === 'Enter') goToNextMatch(); }}
              placeholder={t('proofread.toolbar.findPlaceholder')}
            />
            <Button onClick={goToNextMatch} disabled={matchCount === 0}>{t('proofread.toolbar.next')}</Button>
          </div>
        </Field>
        <Field label={t('proofread.toolbar.replaceWith')} htmlFor="proofread-replace">
          <Input
            id="proofread-replace"
            value={replaceText}
            onChange={(event) => setReplaceText(event.target.value)}
            placeholder={t('proofread.toolbar.replacePlaceholder')}
          />
        </Field>
        {shouldShowTranslation && (
          <Segmented
            label={t('proofread.toolbar.replaceScope')}
            value={searchTarget}
            onChange={setSearchTarget}
            options={[
              { value: 'both', label: t('proofread.toolbar.scopeBoth') },
              { value: 'source', label: t('proofread.toolbar.scopeSource') },
              { value: 'target', label: t('proofread.toolbar.scopeTarget') },
            ]}
          />
        )}
        <Button variant="primary" onClick={handleReplace} disabled={matchCount === 0}>{t('proofread.toolbar.replaceAll')}</Button>
      </Tool>

      <Tool icon={<Clock size={15} />} label={t('proofread.toolbar.timelineShift')} open={tool === 'shift'} onToggle={toggle('shift')}>
        <Segmented
          label={t('proofread.toolbar.direction')}
          value={offsetDirection}
          onChange={setOffsetDirection}
          options={[
            { value: 'forward', label: t('proofread.toolbar.delay') },
            { value: 'backward', label: t('proofread.toolbar.advance') },
          ]}
        />
        <Field label={t('proofread.toolbar.offsetSeconds')} htmlFor="proofread-shift">
          <Input id="proofread-shift" type="number" min={0} step="0.1" value={timeOffset} onChange={(event) => setTimeOffset(event.target.value)} className="tabular-nums" />
        </Field>
        <Button variant="primary" onClick={handleTimeOffset} disabled={!(Number.parseFloat(timeOffset) > 0)}>{t('proofread.toolbar.applyAll')}</Button>
      </Tool>
      {divider}

      <Tool icon={<Split size={15} />} label={t('proofread.toolbar.split')} disabled={currentText.length < 2} open={tool === 'split'} onToggle={toggle('split', handleOpenSplit)} width="w-80">
        <Field label={t('proofread.toolbar.splitPos')} htmlFor="proofread-split">
          <div className="rounded-[var(--radius-md)] bg-lane px-3 py-2 text-sm leading-6">
            {currentText.slice(0, splitPosition)}
            <span className="mx-1 inline-block h-4 w-0.5 translate-y-0.5 rounded bg-brand" aria-hidden="true" />
            {currentText.slice(splitPosition)}
          </div>
          <input
            id="proofread-split"
            type="range"
            min={1}
            max={Math.max(1, currentText.length - 1)}
            value={splitPosition}
            onChange={(event) => {
              const position = Number(event.target.value);
              setSplitPosition(position);
              setSplitTimePercent(percentAt(position, currentText.length));
            }}
            className="w-full accent-[var(--color-brand-strong)]"
          />
        </Field>
        <Field label={t('proofread.toolbar.timeRatio')} htmlFor="proofread-split-time" action={<span className="text-xs tabular-nums text-text-secondary">{splitTimePercent}% / {100 - splitTimePercent}%</span>}>
          <input
            id="proofread-split-time"
            type="range"
            min={10}
            max={90}
            value={splitTimePercent}
            onChange={(event) => setSplitTimePercent(Number(event.target.value))}
            className="w-full accent-[var(--color-brand-strong)]"
          />
        </Field>
        <Button variant="primary" onClick={executeSplit}>{t('proofread.toolbar.split')}</Button>
      </Tool>

      <Tool icon={<Combine size={15} />} label={t('proofread.toolbar.merge')} disabled={subtitles.length < 2} open={tool === 'merge'} onToggle={toggle('merge', handleOpenMergeDialog)}>
        <div className="grid grid-cols-2 gap-3">
          <Field label={t('proofread.toolbar.startIndex')} htmlFor="proofread-merge-from">
            <Input id="proofread-merge-from" type="number" min={1} max={Math.max(1, subtitles.length - 1)} value={mergeStartInput} onChange={(event) => setMergeStartInput(event.target.value)} className="tabular-nums" />
          </Field>
          <Field label={t('proofread.toolbar.endIndex')} htmlFor="proofread-merge-to">
            <Input id="proofread-merge-to" type="number" min={2} max={Math.max(2, subtitles.length)} value={mergeEndInput} onChange={(event) => setMergeEndInput(event.target.value)} className="tabular-nums" />
          </Field>
        </div>
        <p className="field-hint">{t('proofread.toolbar.mergeDesc')}</p>
        <Button variant="primary" onClick={handleMerge}>{t('proofread.toolbar.merge')}</Button>
      </Tool>
      {divider}

      {shouldShowTranslation && (
          <Tool icon={<WandSparkles size={15} />} label={t('proofread.toolbar.polish')} disabled={!current} open={tool === 'polish'} onToggle={toggle('polish', handleOpenAiOptimize)} width="w-[340px]">
            {aiProviders.length === 0 ? (
              <Notice tone="warning">{t('proofread.toolbar.toastNoServiceInSettings')}</Notice>
            ) : (
              <Field label={t('proofread.toolbar.selectAiService')} htmlFor="proofread-polish-provider">
                <Select id="proofread-polish-provider" value={selectedProviderId} onChange={(event) => setSelectedProviderId(event.target.value)}>
                  {aiProviders.map((provider) => <option key={provider.id} value={provider.id}>{provider.name}</option>)}
                </Select>
              </Field>
            )}
            <Field
              label={t('proofread.toolbar.customPrompt')}
              action={
                <button type="button" onClick={() => setShowCustomPrompt(!showCustomPrompt)} aria-expanded={showCustomPrompt} className="text-link text-xs">
                  {t(showCustomPrompt ? 'proofread.toolbar.hideCustom' : 'proofread.toolbar.showCustom')}
                </button>
              }
            >
              {showCustomPrompt && <Textarea value={customPrompt} onChange={(event) => handlePromptChange(event.target.value)} rows={7} aria-label={t('proofread.toolbar.customPrompt')} className="text-xs" />}
            </Field>
            {optimizedText && (
              <Field label={t('proofread.toolbar.aiSuggestion')}>
                <p className="rounded-[var(--radius-md)] bg-lane px-3 py-2 text-sm leading-6">{optimizedText}</p>
              </Field>
            )}
            <div className="flex gap-2">
              <Button variant={optimizedText ? 'secondary' : 'primary'} onClick={() => void handleAiOptimize()} disabled={aiOptimizing || aiProviders.length === 0} className="flex-1">
                {aiOptimizing ? <LoaderCircle size={14} className="animate-spin" /> : <Sparkles size={14} />}
                {t(aiOptimizing ? 'proofread.toolbar.optimizing' : optimizedText ? 'proofread.toolbar.retryOptimize' : 'proofread.toolbar.startOptimize')}
              </Button>
              {optimizedText && <Button variant="primary" onClick={handleAcceptOptimization} className="flex-1">{t('proofread.toolbar.applySuggestion')}</Button>}
            </div>
            <button type="button" onClick={() => { setTool(null); setShowBatchOptimize(true); }} className="text-link self-start text-[13px]">
              {t('proofread.toolbar.fullAiOptimize')}
            </button>
          </Tool>
      )}

      {onConvert && (
        <ActionMenu
          label={t('proofread.editor.openccConvert')}
          variant="ghost"
          align="left"
          className="px-2!"
          items={([['s2t', 'openccS2t'], ['t2s', 'openccT2s'], ['s2twp', 'openccS2twp'], ['s2hk', 'openccS2hk']] as const).map(([config, label]) => ({
            label: t(`proofread.editor.${label}`),
            action: () => onConvert(config),
          }))}
        >
          <Languages size={15} />
          <span className="tool-label">{t('proofread.editor.openccConvert')}</span>
        </ActionMenu>
      )}

      <BatchAiOptimizeDialog
        open={showBatchOptimize}
        onOpenChange={setShowBatchOptimize}
        subtitles={subtitles}
        onApplyOptimizations={handleApplyBatchOptimizations}
      />
    </div>
  );
}
