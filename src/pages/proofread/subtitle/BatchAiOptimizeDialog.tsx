import { useState, useCallback, useEffect, useRef } from 'react';
import { RotateCcw, Sparkles } from 'lucide-react';
import type { Subtitle } from '../useStandaloneSubtitles';
import { getSettings, listTranslationProviders, optimizeSubtitlePrompt } from '../../../lib/tauri';
import { useToast } from '../../../components/ui/Toast';
import { useI18n } from '../../../lib/i18n';
import { Button } from '../../../components/ui/Button';
import { Field } from '../../../components/ui/Field';
import { Input, Select, Textarea } from '../../../components/ui/Input';
import { Modal } from '../../../components/ui/Modal';
import { Notice } from '../../../components/ui/Notice';
import { Progress } from '../../../components/ui/Progress';

interface OptimizationResult {
  id: string;
  index: number;
  sourceContent: string;
  originalTarget: string;
  optimizedTarget: string;
  status: 'success' | 'error' | 'skipped';
  error?: string;
  selected: boolean;
}

interface BatchAiOptimizeDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  subtitles: Subtitle[];
  onApplyOptimizations: (
    optimizations: Array<{ index: number; targetContent: string }>,
  ) => void;
}

export default function BatchAiOptimizeDialog({
  open,
  onOpenChange,
  subtitles,
  onApplyOptimizations,
}: BatchAiOptimizeDialogProps) {
  const { showToast } = useToast();
  const { t } = useI18n();
  const [step, setStep] = useState<'config' | 'running' | 'review'>('config');
  const [aiProviders, setAiProviders] = useState<any[]>([]);
  const [selectedProviderId, setSelectedProviderId] = useState('');
  const [batchSize, setBatchSize] = useState(5);
  const [showCustomPrompt, setShowCustomPrompt] = useState(false);
  const [customPrompt, setCustomPrompt] = useState('');

  // 进度状态
  const [progress, setProgress] = useState(0);
  const [currentBatch, setCurrentBatch] = useState(0);
  const [totalBatches, setTotalBatches] = useState(0);
  const [processedCount, setProcessedCount] = useState(0);
  const cancelledRef = useRef(false);
  const [cancelling, setCancelling] = useState(false);

  // 结果状态
  const [results, setResults] = useState<OptimizationResult[]>([]);
  const [summary, setSummary] = useState<{
    total: number;
    success: number;
    error: number;
    skipped: number;
  } | null>(null);

  const BATCH_PROMPT_CACHE_KEY = 'ai_batch_optimize_prompt';

  const defaultBatchPrompt = `You are a professional subtitle translator and proofreader.

For each subtitle in the input JSON, optimize the translation based on the original text.
1. More accurately convey the original meaning.
2. Use natural and fluent expressions.
3. Be appropriate for subtitle display.
4. Maintain the original tone and style.

Input JSON format:
{
  "id": { "source": "original text", "translation": "current translation" }
}

Output JSON format:
{
  "id": "optimized translation string"
}

IMPORTANT: Return ONLY a valid JSON object. Do not include any markdown format tags like \`\`\`json.`;

  // 加载 AI 服务商（默认选中翻译设置中的 AI 服务商）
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
    try {
      const cached = localStorage.getItem(BATCH_PROMPT_CACHE_KEY);
      if (cached) {
        setCustomPrompt(cached);
        setShowCustomPrompt(true);
      } else {
        setCustomPrompt(defaultBatchPrompt);
      }
    } catch {
      setCustomPrompt(defaultBatchPrompt);
    }
  }, [defaultBatchPrompt]);

  // 保存提示词到缓存
  const savePromptToCache = useCallback(
    (prompt: string) => {
      try {
        if (prompt.trim() !== defaultBatchPrompt.trim()) {
          localStorage.setItem(BATCH_PROMPT_CACHE_KEY, prompt);
        } else {
          localStorage.removeItem(BATCH_PROMPT_CACHE_KEY);
        }
      } catch {}
    },
    [defaultBatchPrompt],
  );

  useEffect(() => {
    if (open) {
      loadAiProviders();
      loadCachedPrompt();
      setStep('config');
      setProgress(0);
      setResults([]);
      setSummary(null);
    }
  }, [open, loadAiProviders, loadCachedPrompt]);

  // 执行批量优化的主线程 (前端分批控制逻辑)
  const handleStartOptimization = useCallback(async (retryOnly = false) => {
    if (aiProviders.length === 0) {
      showToast('error', t('proofread.batchAi.toastNoService'));
      return;
    }

    const subs = retryOnly
      ? results
          .filter((r) => r.status === 'error')
          .map((r) => ({
            id: r.id,
            index: r.index,
            sourceContent: r.sourceContent,
            targetContent: r.originalTarget,
          }))
      : subtitles
          .map((sub, index) => ({
            id: sub.id || String(index + 1),
            index,
            sourceContent: sub.sourceContent || '',
            targetContent: sub.targetContent || '',
          }))
          .filter((sub) => sub.sourceContent.trim());

    if (subs.length === 0) {
      showToast('error', retryOnly ? t('proofread.batchAi.toastNoFailedSubs') : t('proofread.batchAi.toastNoSubs'));
      return;
    }

    cancelledRef.current = false;
    setCancelling(false);
    setStep('running');
    setProgress(0);
    setProcessedCount(0);

    savePromptToCache(customPrompt);

    const total = subs.length;
    const batches: (typeof subs)[] = [];
    for (let i = 0; i < total; i += batchSize) {
      batches.push(subs.slice(i, i + batchSize));
    }

    setTotalBatches(batches.length);
    setCurrentBatch(0);

    const optimizationResults: OptimizationResult[] = [];
    let successCount = 0;
    let errorCount = 0;
    let skippedCount = 0;

    for (let b = 0; b < batches.length; b++) {
      if (cancelledRef.current) break;
      setCurrentBatch(b + 1);
      const currentBatchItems = batches[b];

      const batchInputMap: Record<string, { source: string; translation: string }> = {};
      currentBatchItems.forEach(item => {
        batchInputMap[item.id] = {
          source: item.sourceContent,
          translation: item.targetContent
        };
      });

      const promptText = `${customPrompt}\n\nInput JSON:\n${JSON.stringify(batchInputMap, null, 2)}`;

      let batchSuccess = false;
      let batchOutputs: Record<string, unknown> = {};

      try {
        const res = await optimizeSubtitlePrompt({
          provider: selectedProviderId,
          prompt: promptText,
          expect_json: true,
        });

        if (res.success && res.translated_text) {
          let cleanJson = res.translated_text.trim();
          if (cleanJson.startsWith('```')) {
            cleanJson = cleanJson.replace(/^```[a-zA-Z]*\n/, '').replace(/\n```$/, '');
          }
          cleanJson = cleanJson.trim();

          try {
            const parsed: unknown = JSON.parse(cleanJson);
            if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
              batchOutputs = parsed as Record<string, unknown>;
              batchSuccess = true;
            }
          } catch (e) {
            console.error('Failed to parse batch JSON response:', cleanJson, e);
          }
        }
      } catch (e) {
        console.error('Batch request failed:', e);
      }

      if (cancelledRef.current) break;

      if (!batchSuccess) {
        for (const item of currentBatchItems) {
          if (cancelledRef.current) break;
          try {
            const singlePrompt = `You are a professional subtitle translator and proofreader.
Optimize the following translation based on the original text:
Original: ${item.sourceContent}
Current Translation: ${item.targetContent}

Only output the optimized translation, nothing else.`;

            const singleRes = await optimizeSubtitlePrompt({
              provider: selectedProviderId,
              prompt: singlePrompt,
              expect_json: false,
            });

            if (singleRes.success && singleRes.translated_text) {
              const val = singleRes.translated_text.trim();
              optimizationResults.push({
                id: item.id,
                index: item.index,
                sourceContent: item.sourceContent,
                originalTarget: item.targetContent,
                optimizedTarget: val,
                status: 'success',
                selected: val !== item.targetContent,
              });
              successCount++;
            } else {
              optimizationResults.push({
                id: item.id,
                index: item.index,
                sourceContent: item.sourceContent,
                originalTarget: item.targetContent,
                optimizedTarget: item.targetContent,
                status: 'error',
                error: singleRes.error || t('proofread.batchAi.toastSingleFailed'),
                selected: false,
              });
              errorCount++;
            }
          } catch (err: any) {
            optimizationResults.push({
              id: item.id,
              index: item.index,
              sourceContent: item.sourceContent,
              originalTarget: item.targetContent,
              optimizedTarget: item.targetContent,
              status: 'error',
              error: err.toString(),
              selected: false,
            });
            errorCount++;
          }
          setProcessedCount((prev) => prev + 1);
          setProgress((((b * batchSize) + currentBatchItems.indexOf(item) + 1) / total) * 100);
        }
      } else {
        currentBatchItems.forEach((item) => {
          const rawVal = batchOutputs[item.id];
          const optimizedVal =
            typeof rawVal === 'string' && rawVal.trim().length > 0
              ? rawVal.trim()
              : item.targetContent.trim();
          optimizationResults.push({
            id: item.id,
            index: item.index,
            sourceContent: item.sourceContent,
            originalTarget: item.targetContent,
            optimizedTarget: optimizedVal,
            status: 'success',
            selected: optimizedVal !== item.targetContent,
          });
          successCount++;
        });
        setProcessedCount((prev) => prev + currentBatchItems.length);
        setProgress(((b + 1) / batches.length) * 100);
      }
    }

    if (cancelledRef.current) {
      skippedCount = Math.max(0, total - optimizationResults.length);
    }
    setCancelling(false);

    if (retryOnly) {
      const mergedResults = results.map((r) => {
        const newRes = optimizationResults.find((nr) => nr.id === r.id);
        return newRes ? newRes : r;
      });
      setResults(mergedResults);
      const sCount = mergedResults.filter((r) => r.status === 'success').length;
      const eCount = mergedResults.filter((r) => r.status === 'error').length;
      setSummary({
        total: mergedResults.length,
        success: sCount,
        error: eCount,
        skipped: 0,
      });
    } else {
      setResults(optimizationResults);
      setSummary({
        total,
        success: successCount,
        error: errorCount,
        skipped: skippedCount,
      });
    }
    setStep('review');
  }, [subtitles, results, selectedProviderId, customPrompt, batchSize, aiProviders, savePromptToCache, showToast]);

  const toggleResultSelection = (id: string) => {
    setResults((prev) =>
      prev.map((r) => (r.id === id ? { ...r, selected: !r.selected } : r)),
    );
  };

  const toggleSelectAll = (selected: boolean) => {
    setResults((prev) =>
      prev.map((r) =>
        r.status === 'success' && r.optimizedTarget !== r.originalTarget
          ? { ...r, selected }
          : r,
      ),
    );
  };

  const handleApply = () => {
    const selectedResults = results.filter((r) => r.selected);
    if (selectedResults.length === 0) {
      showToast('error', t('proofread.batchAi.toastNoSelections'));
      return;
    }

    const optimizations = selectedResults.map((r) => ({
      index: r.index,
      targetContent: r.optimizedTarget,
    }));

    onApplyOptimizations(optimizations);
    onOpenChange(false);
    showToast('success', t('proofread.batchAi.toastApplySuccess', { count: optimizations.length }));
  };

  const selectedCount = results.filter((r) => r.selected).length;
  const selectableCount = results.filter(
    (r) => r.status === 'success' && r.optimizedTarget !== r.originalTarget,
  ).length;
  // 没有改动的条目不占地方，只报个数
  const reviewable = results.filter((r) => r.status !== 'success' || r.optimizedTarget !== r.originalTarget);
  const unchangedCount = results.length - reviewable.length;
  const lineCount = subtitles.filter((s) => s.sourceContent?.trim()).length;

  const modalTitle = t(step === 'config' ? 'proofread.batchAi.titleConfig' : step === 'running' ? 'proofread.batchAi.titleRunning' : 'proofread.batchAi.titleReview');
  const modalSubtitle = t(step === 'config' ? 'proofread.batchAi.descConfig' : step === 'running' ? 'proofread.batchAi.descRunning' : 'proofread.batchAi.descReview');

  const modalFooter = step === 'config' ? (
    <>
      <Button variant="ghost" onClick={() => onOpenChange(false)}>{t('common.cancel')}</Button>
      <Button variant="primary" onClick={() => void handleStartOptimization(false)} disabled={aiProviders.length === 0 || lineCount === 0}>
        <Sparkles size={15} />
        {t('proofread.batchAi.start')}
      </Button>
    </>
  ) : step === 'running' ? (
    <Button onClick={() => { cancelledRef.current = true; setCancelling(true); }} disabled={cancelling}>
      {t(cancelling ? 'proofread.batchAi.stopping' : 'proofread.batchAi.stop')}
    </Button>
  ) : (
    <>
      {summary && summary.error > 0 && (
        <Button variant="ghost" onClick={() => void handleStartOptimization(true)} className="mr-auto">
          <RotateCcw size={14} />
          {t('proofread.batchAi.retryFailed', { count: summary.error })}
        </Button>
      )}
      <Button onClick={() => setStep('config')}>{t('proofread.batchAi.reconfigure')}</Button>
      <Button variant="primary" onClick={handleApply} disabled={selectedCount === 0}>
        {t('proofread.batchAi.applySelected', { count: selectedCount })}
      </Button>
    </>
  );

  return (
    <Modal
      open={open}
      onClose={() => {
        if (step !== 'running') onOpenChange(false);
      }}
      disableClose={step === 'running'}
      size={step === 'review' ? '4xl' : 'lg'}
      title={modalTitle}
      subtitle={modalSubtitle}
      closeLabel={t('common.close')}
      footer={modalFooter}
      bodyClassName={step === 'review' ? 'p-0!' : ''}
    >
      {step === 'config' && (
        <div className="space-y-4">
          {aiProviders.length === 0 ? (
            <Notice tone="warning">{t('proofread.batchAi.noServiceAlert')}</Notice>
          ) : (
            <Field label={t('proofread.batchAi.selectService')} htmlFor="batch-polish-provider">
              <Select id="batch-polish-provider" value={selectedProviderId} onChange={(event) => setSelectedProviderId(event.target.value)}>
                {aiProviders.map((provider) => <option key={provider.id} value={provider.id}>{provider.name}</option>)}
              </Select>
            </Field>
          )}
          <Field label={t('proofread.batchAi.batchSize')} htmlFor="batch-polish-size" hint={t('proofread.batchAi.batchSizeDesc')}>
            <div className="flex items-center gap-3">
              <Input
                id="batch-polish-size"
                type="number"
                min={1}
                max={20}
                value={batchSize}
                onChange={(event) => setBatchSize(Math.max(1, Math.min(20, parseInt(event.target.value) || 5)))}
                className="w-20! flex-none tabular-nums"
              />
              <span className="text-[13px] tabular-nums text-text-secondary">
                {t('proofread.batchAi.plan', { count: lineCount, batches: Math.ceil(lineCount / batchSize) })}
              </span>
            </div>
          </Field>
          <Field
            label={t('proofread.batchAi.customPrompt')}
            action={
              <span className="flex gap-3 text-xs">
                {showCustomPrompt && (
                  <button type="button" className="text-link" onClick={() => { setCustomPrompt(defaultBatchPrompt); localStorage.removeItem(BATCH_PROMPT_CACHE_KEY); }}>
                    {t('proofread.batchAi.resetDefault')}
                  </button>
                )}
                <button type="button" className="text-link" aria-expanded={showCustomPrompt} onClick={() => setShowCustomPrompt(!showCustomPrompt)}>
                  {t(showCustomPrompt ? 'proofread.toolbar.hideCustom' : 'proofread.toolbar.showCustom')}
                </button>
              </span>
            }
          >
            {showCustomPrompt && (
              <Textarea value={customPrompt} onChange={(event) => setCustomPrompt(event.target.value)} rows={9} aria-label={t('proofread.batchAi.customPrompt')} className="text-xs" />
            )}
          </Field>
        </div>
      )}

      {step === 'running' && (
        <div className="py-6">
          <Progress value={progress} label={modalTitle} />
          <p className="mt-3 flex justify-between text-[13px] tabular-nums text-text-secondary">
            <span>{t('proofread.batchAi.processed', { processed: processedCount, total: lineCount })}</span>
            <span>{t('proofread.batchAi.currentBatch', { current: currentBatch, total: totalBatches })}</span>
          </p>
        </div>
      )}

      {step === 'review' && (
        <>
          <div className="sticky top-0 z-10 flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-border-subtle bg-surface-card px-5 py-2.5 text-[13px] text-text-secondary">
            <label className="flex items-center gap-2 text-text-primary">
              <input
                type="checkbox"
                checked={selectedCount > 0 && selectedCount === selectableCount}
                disabled={selectableCount === 0}
                onChange={(event) => toggleSelectAll(event.target.checked)}
                className="h-4 w-4 accent-[var(--color-brand-strong)]"
              />
              {t('proofread.batchAi.selectAll', { selected: selectedCount, total: selectableCount })}
            </label>
            {summary && summary.error > 0 && <span className="text-danger">{t('proofread.batchAi.errorCount', { count: summary.error })}</span>}
            {unchangedCount > 0 && <span>{t('proofread.batchAi.unchanged', { count: unchangedCount })}</span>}
          </div>
          <ul className="bg-surface-card">
            {reviewable.map((result) => {
              const changed = result.status === 'success';
              return (
                <li key={result.id} className="border-b border-border-subtle last:border-0">
                  <label className="grid grid-cols-[16px_minmax(0,1fr)] gap-x-3 px-5 py-3">
                    <input
                      type="checkbox"
                      checked={result.selected}
                      onChange={() => toggleResultSelection(result.id)}
                      disabled={!changed}
                      aria-label={`${result.index + 1}`}
                      className="mt-0.5 h-4 w-4 accent-[var(--color-brand-strong)] disabled:opacity-35"
                    />
                    <div className="min-w-0 text-sm leading-6">
                      <p className="text-[13px] text-text-secondary">
                        <span className="mr-2 tabular-nums text-text-tertiary">{result.index + 1}</span>
                        {result.sourceContent}
                      </p>
                      {changed ? (
                        <div className="mt-1 grid gap-x-5 md:grid-cols-2">
                          <p className="text-text-tertiary line-through decoration-text-tertiary/50">{result.originalTarget || t('proofread.batchAi.emptyText')}</p>
                          <p className="font-medium">{result.optimizedTarget}</p>
                        </div>
                      ) : (
                        <p className="mt-1 break-words text-[13px] text-danger">{result.error || t('proofread.batchAi.failed')}</p>
                      )}
                    </div>
                  </label>
                </li>
              );
            })}
            {reviewable.length === 0 && <li className="px-5 py-10 text-center text-text-secondary">{t('proofread.batchAi.noChange')}</li>}
          </ul>
        </>
      )}
    </Modal>
  );
}
