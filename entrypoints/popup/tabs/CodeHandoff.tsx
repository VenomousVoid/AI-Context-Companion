import { useEffect, useMemo, useRef, useState } from 'react';
import { Btn, Card, Muted } from '../ui';
import { askTab } from '@/lib/tab';
import { getSettings, pendingItem, settingsItem } from '@/lib/storage';
import { PROVIDERS, PROVIDER_IDS } from '@/lib/providers';
import { countTokens } from '@/lib/tokens';
import { browser } from '#imports';
import { defaultDensityForTarget } from '@/lib/coding/budget';
import { renderCodingCapsule } from '@/lib/coding/capsule';
import { isExperimentalCodingSource } from '@/lib/coding/extractor';
import { readProgressState } from '@/lib/coding/statusReader';
import { mergeArtifacts, renameArtifact, versionArtifacts } from '@/lib/coding/versioning';
import { parseZipBuffer } from '@/lib/coding/zipReader';
import type { CapsuleDensity, CodeArtifact, ProgressState, SelectorHealthReport } from '@/lib/coding/types';
import type { Conversation, ProviderId, Settings } from '@/lib/types';

const DEFAULT_SOURCE: ProviderId = 'claude';
type Operation = 'capture' | 'import' | 'clear' | 'action';

export default function CodeHandoff() {
  const [chatId, setChatId] = useState('');
  const [sourceProvider, setSourceProvider] = useState<ProviderId>(DEFAULT_SOURCE);
  const [targetProvider, setTargetProvider] = useState<ProviderId>('chatgpt');
  const [density, setDensity] = useState<CapsuleDensity>(defaultDensityForTarget('chatgpt'));
  const [artifacts, setArtifacts] = useState<CodeArtifact[]>([]);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [progress, setProgress] = useState<ProgressState | null>(null);
  const [health, setHealth] = useState<SelectorHealthReport | null>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [settings, setSettings] = useState<Settings | null>(null);
  const [busy, setBusy] = useState<Operation | null>(null);
  const running = useRef(false);
  const [zipInfo, setZipInfo] = useState('');
  const [err, setErr] = useState('');
  const [flash, setFlash] = useState('');

  useEffect(() => settingsItem.watch(setSettings), []);

  // A previous action's timeout must not dismiss the next confirmation.
  useEffect(() => {
    if (!flash) return;
    const timer = setTimeout(() => setFlash(''), 2500);
    return () => clearTimeout(timer);
  }, [flash]);

  // A standalone ZIP has a capsule label, but no persistent chat snapshot.
  const capsule = useMemo(() => {
    if (!progress || !settings) return null;
    return renderCodingCapsule({
      chatId: chatId || `${sourceProvider}:zip`,
      provider: sourceProvider,
      targetProvider,
      progress,
      artifacts: artifacts.filter((a) => selectedIds.has(a.id)),
      density,
      settings,
    });
  }, [chatId, sourceProvider, targetProvider, progress, artifacts, selectedIds, density, settings]);

  const run = async (operation: Operation, task: () => Promise<void>) => {
    // React may not have disabled the controls yet, and drops bypass disabled inputs.
    if (busy || running.current) return;
    running.current = true;
    setBusy(operation);
    setErr('');
    setFlash('');
    try {
      if (operation === 'capture' || operation === 'import') {
        const saved = await getSettings().catch(() => null);
        if (!saved) {
          setErr('Could not load handoff settings. Please try again.');
          return;
        }
        setSettings(saved);
      }
      await task();
    } catch (error) {
      if (operation === 'clear') {
        setErr('Could not clear the saved snapshot. Please try again.');
      } else if (operation !== 'action' && error instanceof Error && error.message) {
        setErr(error.message);
      } else {
        setErr('Could not complete the handoff action. Please try again.');
      }
    } finally {
      running.current = false;
      setBusy(null);
    }
  };

  const handleZipFile = (file: File | undefined) => {
    if (!file) return;
    void run('import', async () => {
      const buf = new Uint8Array(await file.arrayBuffer());
      const res = parseZipBuffer(buf, sourceProvider);
      const merged = versionArtifacts(artifacts, res.artifacts);
      const nextSel = new Set(merged.map((a) => a.id));
      const fallbackProg: ProgressState = progress ?? {
        goal: `Continue project from ${file.name}`,
        stack: [],
        done: [],
        inProgress: [],
        remaining: ['Review extracted files and continue implementation'],
        errors: [],
        decisions: [],
        runInstructions: [],
        source: 'heuristic',
        confidence: 'low',
        capturedAt: Date.now(),
      };
      setArtifacts(merged);
      setSelectedIds(nextSel);
      setProgress(fallbackProg);
      setZipInfo(
        `Parsed ${res.artifacts.length} files (${res.redactedCount} secrets redacted, skipped ${res.skipped.ignored + res.skipped.binary + res.skipped.secretFiles + res.skipped.oversized})`,
      );
    });
  };

  const capture = () =>
    run('capture', async () => {
      const res = await askTab('GET_CODING_STATE');
      if (!res) throw new Error('Open an AI chat tab first (reload once after updating).');
      if (res.streaming) throw new Error('Reply is still streaming — wait for completion.');
      if (!res.ok) throw new Error(res.error || 'Could not read coding state.');

      const conv: Conversation = {
        provider: res.provider,
        title: res.title,
        url: res.url,
        model: res.model,
        messages: res.messages ?? [],
        structured: !!res.structured,
      };

      // Merge with any background-stored rolling snapshot
      const bgRes = await browser.runtime
        .sendMessage({ type: 'GET_CODING_SNAPSHOT', chatId: res.chatId })
        .catch(() => null);
      const prevArts: CodeArtifact[] = bgRes?.snapshot?.artifacts ?? [];
      const merged = versionArtifacts(prevArts, res.artifacts ?? []);

      const prog = readProgressState(conv, Date.now(), res.uiTasks ?? []);
      const sel = new Set(merged.map((a) => a.id));

      setChatId(res.chatId);
      setSourceProvider(res.provider);
      setArtifacts(merged);
      setSelectedIds(sel);
      setProgress(prog);
      setHealth(res.health ?? null);
    });

  const insertCheckpoint = async () => {
    const res: any = await askTab('INSERT_CHECKPOINT');
    if (res?.ok) setFlash('Checkpoint inserted in chat');
    else setFlash(res?.error || 'Could not insert checkpoint');
  };

  const onTargetChange = (nextTarget: ProviderId) => {
    const nextDensity = defaultDensityForTarget(nextTarget);
    setTargetProvider(nextTarget);
    setDensity(nextDensity);
  };

  const toggleFile = (id: string) => {
    const next = new Set(selectedIds);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setSelectedIds(next);
  };

  const commitRename = (id: string) => {
    const nextArts = renameArtifact(artifacts, id, renameDraft);
    setRenamingId(null);
    setRenameDraft('');
    if (nextArts === artifacts){
      if (renameDraft.trim()){
        setFlash('Rename not applied: that file name is invalid or already used.')
      }
      return;
    }
    setArtifacts(nextArts);
  };

  const mergeIntoFirst = (sourceId: string) => {
    const target = artifacts.find((a) => a.id !== sourceId);
    if (!target) return;
    const nextArts = mergeArtifacts(artifacts, sourceId, target.id);
    const nextSel = new Set(nextArts.map((a) => a.id));
    setArtifacts(nextArts);
    setSelectedIds(nextSel);
    setFlash(`Merged into ${target.path}`);
  };

  const resetProject = () => {
    setChatId('');
    setSourceProvider(DEFAULT_SOURCE);
    setArtifacts([]);
    setSelectedIds(new Set());
    setProgress(null);
    setHealth(null);
    setRenamingId(null);
    setRenameDraft('');
    setZipInfo('');
    setErr('');
  };

  const clearSnapshot = async () => {
    if (chatId) {
      const response = await browser.runtime.sendMessage({ type: 'CLEAR_CODING_SNAPSHOT', chatId });
      if (response?.ok !== true) throw new Error('Snapshot deletion was not confirmed');
    }
    resetProject();
    setFlash('Snapshot cleared');
  };

  const copyDiagnostics = async () => {
    const diag = {
      health,
      artifactCount: artifacts.length,
      progressSource: progress?.source ?? null,
      progressConfidence: progress?.confidence ?? null,
      isStale: progress?.isStale ?? false,
    };
    await navigator.clipboard.writeText(JSON.stringify(diag, null, 2));
    setFlash('Diagnostics copied');
  };

  const transfer = async () => {
    if (!capsule) return;
    await pendingItem.setValue({
      provider: targetProvider,
      text: capsule.text,
      expires: Date.now() + 120_000,
    });
    await navigator.clipboard.writeText(capsule.text).catch(() => {});
    await browser.tabs.create({ url: PROVIDERS[targetProvider].newUrl });
  };

  return (
    <fieldset disabled={!!busy} className="flex min-w-0 flex-col gap-2.5">
      <div className="flex gap-1.5">
        <Btn variant="primary" className="flex-1" onClick={capture}>
          {busy === 'capture' ? 'Scanning code…' : 'Capture Code State'}
        </Btn>
        <Btn onClick={() => run('action', insertCheckpoint)} title="Insert <<<HANDOFF_STATUS>>> checkpoint prompt">
          🏁 Checkpoint
        </Btn>
        <Btn onClick={() => run('clear', clearSnapshot)} title="Clear saved coding snapshot for this chat">
          Clear
        </Btn>
      </div>

      <label
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          handleZipFile(e.dataTransfer.files?.[0]);
        }}
        className="flex cursor-pointer items-center justify-between rounded-xl border border-dashed border-white/20 bg-white/5 px-3 py-2 text-[11px] text-white/75 hover:border-indigo-400/60 hover:bg-white/10 transition"
      >
        <span>📦 Drop project .zip (or click to attach locally)</span>
        <input
          type="file"
          accept=".zip,application/zip"
          className="hidden"
          onChange={(e) => {
            const file = e.currentTarget.files?.[0];
            e.currentTarget.value = '';
            handleZipFile(file);
          }}
        />
      </label>

      {zipInfo && <Muted className="text-emerald-300">{zipInfo}</Muted>}
      {err && <Muted className="text-rose-300">{err}</Muted>}

      {!capsule && !progress && !health && !err && !busy && !zipInfo && (
        <Card className="flex flex-col gap-1.5">
          <span className="text-[12px] font-semibold text-white/90">Start a code handoff</span>
          <Muted>Capture Code State to collect code and conversation progress from your active AI chat.</Muted>
          <Muted>
            Use Checkpoint to add a structured progress marker to the conversation for a clearer handoff later.
          </Muted>
          <Muted>You can also drop or attach a project ZIP to include local files.</Muted>
        </Card>
      )}

      {health && (
        <div
          className={`flex items-start justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-[11px] ${
            health.ok
              ? 'border-emerald-400/25 bg-emerald-500/10 text-emerald-200'
              : 'border-amber-400/30 bg-amber-500/15 text-amber-200'
          }`}
        >
          <span className="min-w-0 flex-1">
            {health.ok ? (
              `Selectors healthy (${health.matchedCodeBlocks} blocks)`
            ) : (
              <>
                {health.matchedMessages === 0 && (
                  <span>
                    The extension couldn't identify the expected conversation elements. Reload the AI chat tab and try
                    capturing again.
                  </span>
                )}
                {health.missedArtifactCards > 0 && (
                  <span>
                    {health.matchedMessages === 0 ? ' ' : ''}
                    Some downloadable file cards weren't recognized. Download the project ZIP and attach it below to
                    include those files.
                  </span>
                )}
                {health.matchedMessages > 0 && health.missedArtifactCards === 0 && (
                  <span>
                    Some page elements couldn't be recognized. Reload the AI chat tab and try capturing again.
                  </span>
                )}
              </>
            )}
            {isExperimentalCodingSource(sourceProvider) && (
              <span className="ml-1.5 rounded bg-amber-500/20 px-1 py-0.5 text-[9.5px] text-amber-200">
                Experimental source capture
              </span>
            )}
          </span>
          <button
            type="button"
            onClick={() => run('action', copyDiagnostics)}
            className="shrink-0 underline text-[10.5px] hover:text-white"
          >
            Copy diagnostics
          </button>
        </div>
      )}

      {progress && (
        <Card className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between text-[11px]">
            <span className="font-semibold text-white/90">
              Progress ({progress.source} · {progress.confidence})
            </span>
            {progress.isStale && (
              <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] text-amber-200">
                Stale ({progress.messagesSinceCheckpoint} msgs ago)
              </span>
            )}
          </div>
          <p className="text-[11px] text-white/70 line-clamp-2">{progress.goal}</p>
          {progress.source === 'heuristic' && (
            <Muted>
              This is an estimate inferred from conversation content. It may be incomplete, so review it before using
              the handoff.
            </Muted>
          )}
        </Card>
      )}

      {capsule && (
        <Card className="flex flex-col gap-2">
          <div className="flex items-center justify-between gap-2">
            <select
              value={targetProvider}
              onChange={(e) => onTargetChange(e.target.value as ProviderId)}
              className="rounded-lg bg-[#14162a] border border-white/15 px-2 py-1 text-[11px] text-white"
            >
              {PROVIDER_IDS.map((id) => (
                <option key={id} value={id}>
                  Target: {PROVIDERS[id].name}
                </option>
              ))}
            </select>

            <div className="flex rounded-lg border border-white/15 overflow-hidden text-[11px]">
              {(['lean', 'full'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setDensity(m)}
                  className={`px-2 py-1 capitalize ${
                    density === m ? 'bg-indigo-500 text-white font-semibold' : 'bg-white/5 text-white/65'
                  }`}
                >
                  {m}
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center justify-between text-[11px] text-white/70">
            <span>
              ~{capsule.tokenEstimate.toLocaleString()} / {capsule.budgetTokens.toLocaleString()} tok (approx)
            </span>
            <span className="text-emerald-300">🛡️ {capsule.redactedCount} redacted (best-effort)</span>
          </div>

          {artifacts.length > 0 && (
            <div className="max-h-36 overflow-y-auto flex flex-col gap-1 pr-1">
              {artifacts.map((a) => (
                <div
                  key={a.id}
                  className="flex items-center justify-between gap-1.5 rounded-lg bg-white/5 px-2 py-1 text-[11px]"
                >
                  <label className="flex items-center gap-1.5 min-w-0 flex-1 cursor-pointer">
                    <input type="checkbox" checked={selectedIds.has(a.id)} onChange={() => toggleFile(a.id)} />
                    {renamingId === a.id ? (
                      <input
                        value={renameDraft}
                        onChange={(e) => setRenameDraft(e.target.value)}
                        onKeyDown={(e) => e.key === 'Enter' && commitRename(a.id)}
                        onBlur={() => commitRename(a.id)}
                        className="w-28 rounded bg-black/40 px-1 text-[11px] text-white border border-indigo-400/50"
                        autoFocus
                      />
                    ) : (
                      <span
                        className="truncate text-white/90"
                        title="Double-click to rename"
                        onDoubleClick={() => {
                          if (busy || running.current) return;
                          setRenamingId(a.id);
                          setRenameDraft(a.path);
                        }}
                      >
                        {a.path}
                      </span>
                    )}
                  </label>
                  <div className="flex items-center gap-1 shrink-0 text-[10px] text-white/55">
                    <span>{a.status}</span>
                    <span>~{countTokens(a.content)}t</span>
                    {artifacts.length > 1 && (
                      <button
                        type="button"
                        onClick={() => mergeIntoFirst(a.id)}
                        className="text-indigo-300 hover:underline"
                        title="Merge into first file"
                      >
                        merge
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}

          <div className="flex flex-wrap gap-1.5 pt-1">
            <Btn
              variant="primary"
              className="flex-1"
              onClick={() =>
                run('action', async () => {
                  await navigator.clipboard.writeText(capsule.text);
                  setFlash('Code capsule copied');
                })
              }
            >
              Copy Capsule
            </Btn>
            <Btn onClick={() => run('action', transfer)}>Open in {PROVIDERS[targetProvider].name}</Btn>
            {settings?.attachMdExperimental && (
              <Btn
                onClick={() =>
                  run('action', async () => {
                    const res: any = await askTab('ATTACH_CODING_MD', { text: capsule.text });
                    if (res?.mode === 'attached') setFlash('Attached handoff-context.md');
                    else if (res?.mode === 'pasted') setFlash('Attach unavailable — pasted into chat');
                    else setFlash('Could not attach or paste');
                  })
                }
              >
                📎 Attach .md (Exp.)
              </Btn>
            )}
          </div>
        </Card>
      )}

      {flash && <Muted className="text-emerald-300">{flash}</Muted>}
    </fieldset>
  );
}
