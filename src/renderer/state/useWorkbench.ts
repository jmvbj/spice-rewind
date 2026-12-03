import { useCallback, useMemo, useReducer } from "react";
import type { AsciiSelection } from "../../core";
import {
  computeView,
  INITIAL_WORKBENCH,
  workbenchReducer,
  type SlotFile,
  type DiffMode,
  type SlotId,
  type WorkbenchView,
} from "./workbench";

export interface Workbench {
  view: WorkbenchView;
  /** Per-file read failures (e.g. unreadable file), shown in the UI. */
  readErrors: string[];
  loadFile: (slot: SlotId, file: File) => Promise<void>;
  dropFiles: (files: File[]) => Promise<void>;
  clear: (slot: SlotId) => void;
  setDiffMode: (mode: DiffMode) => void;
  setChangedNetsOnly: (value: boolean) => void;
  selectAscii: (selection: AsciiSelection | null) => void;
  /** Load already-read texts (bundled samples): first = old, second = new. */
  loadTexts: (oldFile: SlotFile, newFile: SlotFile) => void;
}

async function toSlotFile(f: File): Promise<SlotFile> {
  return { name: f.name, text: await f.text() };
}

export function useWorkbench(): Workbench {
  const [state, dispatch] = useReducer(workbenchReducer, INITIAL_WORKBENCH);
  const [readErrors, setReadErrors] = useReducer(
    (_: string[], next: string[]) => next,
    [] as string[],
  );

  // Heavy work (parse, generate, diff, audit) reruns only when the inputs change.
  const view = useMemo(() => computeView(state), [state]);

  const loadFile = useCallback(async (slot: SlotId, file: File) => {
    try {
      dispatch({ type: "setFile", slot, file: await toSlotFile(file) });
      setReadErrors([]);
    } catch (e) {
      console.error("Failed to read file", file.name, e);
      setReadErrors([`${file.name}: ${e instanceof Error ? e.message : String(e)}`]);
    }
  }, []);

  const dropFiles = useCallback(async (files: File[]) => {
    const ok: SlotFile[] = [];
    const errs: string[] = [];
    for (const f of files.slice(0, 2)) {
      try {
        ok.push(await toSlotFile(f));
      } catch (e) {
        console.error("Failed to read file", f.name, e);
        errs.push(`${f.name}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    setReadErrors(errs);
    if (ok.length > 0) dispatch({ type: "dropFiles", files: ok });
  }, []);

  const clear = useCallback((slot: SlotId) => dispatch({ type: "clear", slot }), []);

  const setDiffMode = useCallback((mode: DiffMode) => dispatch({ type: "setDiffMode", mode }), []);
  const setChangedNetsOnly = useCallback(
    (value: boolean) => dispatch({ type: "setChangedNetsOnly", value }),
    [],
  );

  const selectAscii = useCallback(
    (selection: AsciiSelection | null) => dispatch({ type: "selectAscii", selection }),
    [],
  );

  const loadTexts = useCallback((oldFile: SlotFile, newFile: SlotFile) => {
    setReadErrors([]);
    dispatch({ type: "dropFiles", files: [oldFile, newFile] });
  }, []);

  return {
    view,
    readErrors,
    loadFile,
    dropFiles,
    clear,
    loadTexts,
    setDiffMode,
    setChangedNetsOnly,
    selectAscii,
  };
}
