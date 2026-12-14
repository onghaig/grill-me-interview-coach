import { useEffect, useRef, useState } from 'react';
import { Play, ListChecks, X, CheckCircle2, XCircle } from 'lucide-react';
import type { CodingSpec } from '../../prompts/interviewer';
import { runPython, summarizeRun, RunResult } from '../utils/pyRunner';
import { Annotation, Compartment, EditorState, Extension } from '@codemirror/state';
import {
  EditorView,
  keymap,
  lineNumbers,
  highlightActiveLine,
  highlightActiveLineGutter,
  highlightSpecialChars,
  drawSelection,
  dropCursor,
  rectangularSelection,
  crosshairCursor,
  placeholder,
} from '@codemirror/view';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import {
  StreamLanguage,
  bracketMatching,
  foldGutter,
  foldKeymap,
  indentOnInput,
  indentUnit,
} from '@codemirror/language';
import { autocompletion, closeBrackets, closeBracketsKeymap, completionKeymap } from '@codemirror/autocomplete';
import { highlightSelectionMatches, searchKeymap } from '@codemirror/search';
import { python } from '@codemirror/lang-python';
import { javascript } from '@codemirror/lang-javascript';
import { java } from '@codemirror/lang-java';
import { cpp } from '@codemirror/lang-cpp';
import { go } from '@codemirror/legacy-modes/mode/go';
import { vscodeDark } from '@uiw/codemirror-theme-vscode';
import { indentationMarkers } from '@replit/codemirror-indentation-markers';

export const LANGUAGES = ['Python', 'JavaScript', 'TypeScript', 'Java', 'C++', 'Go'];

const externalChange = Annotation.define<boolean>();

function languageExtension(language: string): Extension {
  switch (language) {
    case 'JavaScript':
      return javascript();
    case 'TypeScript':
      return javascript({ typescript: true });
    case 'Java':
      return java();
    case 'C++':
      return cpp();
    case 'Go':
      return StreamLanguage.define(go);
    default:
      return python();
  }
}

// Sit on the app's dark slate surface while keeping VS Code Dark+ token colours
const appTheme = EditorView.theme(
  {
    '&': { height: '100%', backgroundColor: '#020617', fontSize: '13px' },
    '&.cm-focused': { outline: 'none' },
    '.cm-scroller': { fontFamily: "'JetBrains Mono', 'Fira Code', ui-monospace, SFMono-Regular, Menlo, Consolas, monospace", lineHeight: '1.6' },
    '.cm-content': { padding: '12px 0' },
    '.cm-gutters': { backgroundColor: '#020617', borderRight: '1px solid #1e293b', color: '#475569' },
    '.cm-activeLineGutter': { backgroundColor: '#0f172a', color: '#cbd5e1' },
    '.cm-activeLine': { backgroundColor: '#0f172a99' },
    '.cm-tooltip': { backgroundColor: '#0f172a', border: '1px solid #334155', borderRadius: '6px' },
    '.cm-panels': { backgroundColor: '#0f172a', color: '#e2e8f0' },
    '.cm-panels input, .cm-panels button': { fontSize: '12px' },
  },
  { dark: true },
);

interface CodeEditorProps {
  code: string;
  language: string;
  onChange: (code: string) => void;
  onLanguageChange: (language: string) => void;
  /** What the Run tests button can execute, for questions from the library. */
  spec?: CodingSpec;
  /** Called with a short text version of each run so the interviewer can see it. */
  onRunSummary?: (summary: string) => void;
}

export function CodeEditor({ code, language, onChange, onLanguageChange, spec, onRunSummary }: CodeEditorProps) {
  const [running, setRunning] = useState<string | null>(null);
  const [result, setResult] = useState<RunResult | null>(null);
  const [runError, setRunError] = useState<string | null>(null);
  const canRunTests = !!spec && spec.mode !== 'none' && spec.tests.length > 0;

  const run = async (mode: 'exec' | 'tests') => {
    if (running) return;
    setRunError(null);
    setRunning('Starting...');
    try {
      const r = await runPython(code, mode === 'tests' ? spec! : null, mode, setRunning);
      setResult(r);
      onRunSummary?.(summarizeRun(r));
    } catch (err: any) {
      setResult(null);
      setRunError(err?.message || 'Could not run your code.');
    } finally {
      setRunning(null);
    }
  };

  const hostRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const langCompartment = useRef(new Compartment());
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const initial = useRef({ code, language });

  // Create the editor once
  useEffect(() => {
    if (!hostRef.current) return;
    const view = new EditorView({
      parent: hostRef.current,
      state: EditorState.create({
        doc: initial.current.code,
        extensions: [
          lineNumbers(),
          highlightActiveLineGutter(),
          highlightSpecialChars(),
          history(),
          foldGutter(),
          drawSelection(),
          dropCursor(),
          EditorState.allowMultipleSelections.of(true),
          indentUnit.of('    '),
          EditorState.tabSize.of(4),
          indentOnInput(),
          bracketMatching(),
          closeBrackets(),
          autocompletion(),
          rectangularSelection(),
          crosshairCursor(),
          highlightActiveLine(),
          highlightSelectionMatches(),
          indentationMarkers({ highlightActiveBlock: false }),
          placeholder('Write your code here'),
          keymap.of([
            ...closeBracketsKeymap,
            ...defaultKeymap,
            ...searchKeymap,
            ...historyKeymap,
            ...foldKeymap,
            ...completionKeymap,
            indentWithTab,
          ]),
          vscodeDark,
          appTheme,
          langCompartment.current.of(languageExtension(initial.current.language)),
          EditorView.updateListener.of((u) => {
            if (u.docChanged && !u.transactions.some((t) => t.annotation(externalChange))) {
              onChangeRef.current(u.state.doc.toString());
            }
          }),
        ],
      }),
    });
    viewRef.current = view;
    return () => {
      view.destroy();
      viewRef.current = null;
    };
  }, []);

  // Language switches
  useEffect(() => {
    viewRef.current?.dispatch({ effects: langCompartment.current.reconfigure(languageExtension(language)) });
  }, [language]);

  // Code replaced from outside (resume, restore), without echoing it back as a user edit
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const current = view.state.doc.toString();
    if (current !== code) {
      view.dispatch({
        changes: { from: 0, to: current.length, insert: code },
        annotations: externalChange.of(true),
      });
    }
  }, [code]);

  return (
    <div className="w-full h-full flex flex-col bg-slate-950">
      <div className="flex items-center justify-between px-3 py-2 border-b border-slate-800 bg-slate-900/60">
        <span className="text-[11px] font-mono text-slate-400">
          The interviewer sees your code a moment after you stop typing
        </span>
        <div className="flex items-center gap-2">
        {language === 'Python' && (
          <>
            <button
              onClick={() => run('exec')}
              disabled={!!running || !code.trim()}
              className="flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs border border-slate-700 text-slate-200 hover:bg-slate-800 disabled:opacity-40"
              title="Run your code and show what it prints"
            >
              <Play className="w-3 h-3" /> Run
            </button>
            {canRunTests && (
              <button
                onClick={() => run('tests')}
                disabled={!!running || !code.trim()}
                className="flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs bg-indigo-600 hover:bg-indigo-500 text-white disabled:opacity-40"
                title="Run your code against the test cases"
              >
                <ListChecks className="w-3 h-3" /> Run tests
              </button>
            )}
          </>
        )}
        <select
          value={language}
          onChange={(e) => onLanguageChange(e.target.value)}
          className="bg-slate-800 border border-slate-700 rounded-lg px-2 py-1 text-xs text-slate-200"
        >
          {LANGUAGES.map((l) => (
            <option key={l}>{l}</option>
          ))}
        </select>
        </div>
      </div>
      <div ref={hostRef} className="flex-1 min-h-0 overflow-hidden" />
      {(running || result || runError) && (
        <div className="shrink-0 max-h-[45%] overflow-y-auto border-t border-slate-800 bg-slate-900/70 p-3 text-xs font-mono select-text">
          <div className="flex items-center justify-between mb-2">
            <span className="text-[11px] uppercase tracking-wider text-slate-500">{running ? running : 'Output'}</span>
            {!running && (
              <button onClick={() => { setResult(null); setRunError(null); }} className="text-slate-500 hover:text-slate-300" aria-label="Close output">
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
          {runError && <p className="text-rose-400 whitespace-pre-wrap">{runError}</p>}
          {result && (
            <>
              {result.tests.length > 0 && (
                <p className="text-slate-200 mb-2">
                  {result.tests.filter((t) => t.ok).length} of {result.tests.length} tests passed
                </p>
              )}
              {result.tests.map((t, i) => (
                <div key={i} className="mb-1.5 flex gap-2">
                  {t.ok ? <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" /> : <XCircle className="w-3.5 h-3.5 text-rose-400 shrink-0 mt-0.5" />}
                  <div className="min-w-0 text-slate-300 break-words">
                    {t.hidden ? (
                      <span>Hidden test {t.ok ? 'passed' : 'failed'}</span>
                    ) : (
                      <>
                        <div>Input: {t.input}</div>
                        {!t.ok && (
                          <>
                            <div>Expected: {t.expected}</div>
                            <div className="text-rose-300">{t.error ? t.error : `Got: ${t.actual}`}</div>
                          </>
                        )}
                      </>
                    )}
                  </div>
                </div>
              ))}
              {result.error && <pre className="text-rose-400 whitespace-pre-wrap">{result.error}</pre>}
              {result.stdout && <pre className="text-slate-300 whitespace-pre-wrap">{result.stdout}</pre>}
              {!result.error && !result.stdout && result.tests.length === 0 && <span className="text-slate-500">Ran with no output.</span>}
            </>
          )}
        </div>
      )}
    </div>
  );
}
